import {
  ContactExtractorService,
  SsrfGuard,
  type ContactExtractionResult,
} from '@dokanmela/core';
import {
  JobType,
  Prisma,
  prisma as defaultPrisma,
  type PrismaClient,
} from '@dokanmela/db';
import { Worker, type ConnectionOptions, type Job } from 'bullmq';
import { workerEnv } from '../config/redis.js';
import { WORKER_QUEUES } from '../queues/index.js';
import { JobRunService } from '../services/job-run.service.js';
import { buildBrowserInspectJobId } from '../utils/job-id.js';

/** Source provider recorded for Playwright-rendered page evidence. */
export const BROWSER_INSPECTION_PROVIDER = 'BROWSER_INSPECTION';

/** Which known public surface of the lead should be rendered. */
export type BrowserInspectTarget = 'facebook' | 'website';

export interface BrowserInspectJobPayload {
  leadId: string;
  /** Public surface to render; defaults to the Facebook page, then website. */
  target?: BrowserInspectTarget;
  /**
   * Explicit URL to render. It must match one of the lead's recorded public
   * URLs so a queued payload can never turn the browser into an SSRF proxy.
   */
  url?: string;
  /** Owning search job; falls back to the oldest `SearchJobLead` link. */
  searchJobId?: string;
  bullmqJobId?: string;
  timeoutMs?: number;
}

export interface BrowserInspectContact {
  type: string;
  value: string;
  foundIn: string;
}

export interface BrowserInspectProcessorResult {
  leadId: string;
  searchJobId: string | null;
  requestedUrl: string;
  finalUrl: string;
  title: string | null;
  httpStatus: number | null;
  renderedTextLength: number;
  likelyJavaScriptRendered: boolean;
  businessNameMentioned: boolean;
  contacts: BrowserInspectContact[];
  evidenceRecorded: boolean;
}

/** Raw page snapshot captured by a browser (or a test double). */
export interface BrowserPageSnapshot {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number | null;
  title: string;
  metaDescription: string | null;
  /** HTML returned by the server before client-side scripts executed. */
  initialHtml: string;
  /** Fully rendered DOM after scripts executed. */
  renderedHtml: string;
  /** Visible text extracted from the rendered DOM. */
  renderedText: string;
}

export interface BrowserPageInspectOptions {
  timeoutMs?: number;
}

/** Renders a public page in a real browser. */
export interface BrowserPageInspector {
  capture(
    url: string,
    options?: BrowserPageInspectOptions
  ): Promise<BrowserPageSnapshot>;
}

export interface BrowserInspectProcessorDependencies {
  client?: PrismaClient;
  inspector?: BrowserPageInspector;
  ssrfGuard?: Pick<SsrfGuard, 'assertSafeUrl'>;
  contactExtractor?: Pick<ContactExtractorService, 'extract'>;
  jobRunService?: JobRunService;
  /** Defaults to `ENABLE_BROWSER_INSPECTION`. */
  enabled?: boolean;
}

export interface BrowserInspectProcessContext {
  attemptNumber?: number;
  reportProgress?: (progress: number) => Promise<void> | void;
  now?: Date;
}

interface JobRunTracking {
  searchJobId: string;
  bullmqJobId: string;
}

type BrowserInspectLead = Prisma.LeadGetPayload<{
  include: { sources: true; contacts: true };
}>;

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TEXT_SNIPPET_CHARS = 1500;
const MAX_RENDERED_TEXT_CHARS = 50_000;
const MAX_CONTACTS = 25;
/** Below this much text a page is treated as "empty shell" HTML. */
const MIN_RENDERED_TEXT_CHARS = 200;

const PLAYWRIGHT_SURFACE = 'playwright';
const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface PlaywrightRouteRequest {
  resourceType(): string;
}

interface PlaywrightRoute {
  request(): PlaywrightRouteRequest;
  abort(): Promise<void>;
  continue(): Promise<void>;
}

interface PlaywrightResponse {
  status(): number;
  text(): Promise<string>;
}

interface PlaywrightPage {
  goto(
    url: string,
    options?: {
      waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' | 'commit';
      timeout?: number;
    }
  ): Promise<PlaywrightResponse | null>;
  content(): Promise<string>;
  title(): Promise<string>;
  url(): string;
  evaluate(expression: string): Promise<unknown>;
  close(): Promise<void>;
}

interface PlaywrightContext {
  newPage(): Promise<PlaywrightPage>;
  route(
    url: string,
    handler: (route: PlaywrightRoute) => Promise<void>
  ): Promise<void>;
  close(): Promise<void>;
}

interface PlaywrightBrowser {
  newContext(options?: Record<string, unknown>): Promise<PlaywrightContext>;
  close(): Promise<void>;
}

interface PlaywrightModule {
  chromium: {
    launch(options?: Record<string, unknown>): Promise<PlaywrightBrowser>;
  };
}

/**
 * Strips non-rendered elements and tags so the server HTML can be compared
 * with the browser-rendered text. Entity decoding is intentionally coarse;
 * the result is only used for a JavaScript-rendering heuristic.
 */
function stripHtmlToText(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUrlKey(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    return null;
  }

  try {
    const url = new URL(trimmed);
    const path = url.pathname.replace(/\/+$/, '');
    return `${url.protocol}//${url.host}${path}${url.search}`.toLowerCase();
  } catch {
    return null;
  }
}

/** Every public URL already attributed to the lead. */
function collectKnownUrls(lead: BrowserInspectLead): string[] {
  return [
    lead.facebookUrl,
    lead.websiteUrl,
    ...lead.sources.map(source => source.sourceUrl),
    ...lead.contacts.map(contact => contact.sourceUrl),
  ].filter((value): value is string => Boolean(value?.trim()));
}

function isKnownLeadUrl(lead: BrowserInspectLead, candidate: string): boolean {
  const key = normalizeUrlKey(candidate);

  return (
    key !== null &&
    collectKnownUrls(lead).some(url => normalizeUrlKey(url) === key)
  );
}

function resolveTargetUrl(
  lead: BrowserInspectLead,
  payload: BrowserInspectJobPayload
): string {
  const explicit = payload.url?.trim();

  if (explicit) {
    if (!isKnownLeadUrl(lead, explicit)) {
      throw new Error(
        `Refusing to inspect URL that is not attributed to lead ${lead.id}`
      );
    }

    return explicit;
  }

  if (payload.target === 'website') {
    if (lead.websiteUrl?.trim()) {
      return lead.websiteUrl.trim();
    }

    throw new Error(`Lead has no website URL to inspect: ${lead.id}`);
  }

  const fallback =
    lead.facebookUrl?.trim() ||
    lead.websiteUrl?.trim() ||
    lead.sources.find(source => Boolean(source.sourceUrl?.trim()))?.sourceUrl;

  if (fallback?.trim()) {
    return fallback.trim();
  }

  throw new Error(`Lead has no public URL to inspect: ${lead.id}`);
}

function toSnapshotText(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Playwright-backed inspector.
 *
 * Playwright is imported lazily so the worker daemon starts — and the whole
 * processor stays testable — without Chromium installed. Browser inspection is
 * opt-in (`ENABLE_BROWSER_INSPECTION=true`) and keeps the default worker image
 * lean.
 */
export class PlaywrightBrowserInspector implements BrowserPageInspector {
  async capture(
    url: string,
    options: BrowserPageInspectOptions = {}
  ): Promise<BrowserPageSnapshot> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const playwright = await loadPlaywright();
    let browser: PlaywrightBrowser;

    try {
      browser = await playwright.chromium.launch({
        headless: true,
        // Containers commonly run as root; Chromium cannot sandbox there.
        args: ['--disable-dev-shm-usage', '--no-sandbox'],
      });
    } catch (error) {
      throw new Error(
        'Unable to launch Chromium. Run `pnpm exec playwright install chromium` ' +
          'so the browser binaries are available to the worker.',
        { cause: error }
      );
    }

    let context: PlaywrightContext | null = null;

    try {
      context = await browser.newContext({
        userAgent: DEFAULT_USER_AGENT,
        locale: 'en-US',
        viewport: { width: 1366, height: 768 },
      });

      // Verification only needs text and markup; skipping media keeps each
      // render cheap on the low-concurrency queue.
      await context.route('**/*', async route => {
        const type = route.request().resourceType();

        if (type === 'image' || type === 'media' || type === 'font') {
          await route.abort();
          return;
        }

        await route.continue();
      });

      const page = await context.newPage();

      let response: PlaywrightResponse | null = null;

      try {
        response = await page.goto(url, {
          waitUntil: 'networkidle',
          timeout: timeoutMs,
        });
      } catch {
        // Pages with long-polling or analytics beacons never reach
        // `networkidle`; the DOM is still usable once it has loaded.
        response = await page.goto(url, {
          waitUntil: 'domcontentloaded',
          timeout: timeoutMs,
        });
      }

      const [title, renderedHtml, renderedText, metaDescription] =
        await Promise.all([
          page.title(),
          page.content(),
          page
            .evaluate('document.body ? document.body.innerText : ""')
            .then(toSnapshotText),
          page
            .evaluate(
              'document.querySelector(\'meta[name="description"]\')?.getAttribute("content") ?? ""'
            )
            .then(toSnapshotText),
        ]);

      let initialHtml = '';

      if (response) {
        try {
          initialHtml = await response.text();
        } catch {
          // The body may be discarded for downloads or aborted navigations.
          initialHtml = '';
        }
      }

      return {
        requestedUrl: url,
        finalUrl: page.url() || url,
        httpStatus: response?.status() ?? null,
        title,
        metaDescription: metaDescription.trim() || null,
        initialHtml,
        renderedHtml,
        renderedText,
      };
    } finally {
      await context?.close().catch(() => undefined);
      await browser.close().catch(() => undefined);
    }
  }
}

async function loadPlaywright(): Promise<PlaywrightModule> {
  try {
    return (await import(PLAYWRIGHT_SURFACE)) as PlaywrightModule;
  } catch (error) {
    throw new Error(
      'Playwright is not installed. Run `pnpm --filter @dokanmela/worker add playwright` ' +
        'and `pnpm exec playwright install chromium` before enabling ' +
        'ENABLE_BROWSER_INSPECTION.',
      { cause: error }
    );
  }
}

/**
 * Renders JavaScript-heavy public landing pages (Facebook pages, link-in-bio
 * sites) and records what actually rendered as `BROWSER_INSPECTION` evidence.
 *
 * The processor never updates lead status or score: it only adds an auditable
 * page snapshot so later extraction can rely on server-rendered-by-script
 * content that a plain HTTP probe cannot see.
 */
export class BrowserInspectProcessor {
  private readonly client: PrismaClient;
  private readonly inspector: BrowserPageInspector;
  private readonly ssrfGuard: Pick<SsrfGuard, 'assertSafeUrl'>;
  private readonly contactExtractor: Pick<ContactExtractorService, 'extract'>;
  private readonly jobRunService: JobRunService;
  private readonly enabled: boolean;

  constructor(deps: BrowserInspectProcessorDependencies = {}) {
    this.client = deps.client ?? defaultPrisma;
    this.inspector = deps.inspector ?? new PlaywrightBrowserInspector();
    this.ssrfGuard = deps.ssrfGuard ?? new SsrfGuard();
    this.contactExtractor =
      deps.contactExtractor ?? new ContactExtractorService();
    this.jobRunService = deps.jobRunService ?? new JobRunService(this.client);
    this.enabled = deps.enabled ?? workerEnv.ENABLE_BROWSER_INSPECTION;
  }

  async process(
    payload: BrowserInspectJobPayload,
    context: BrowserInspectProcessContext = {}
  ): Promise<BrowserInspectProcessorResult> {
    if (!this.enabled) {
      throw new Error(
        'Browser inspection is disabled. Set ENABLE_BROWSER_INSPECTION=true to enable it.'
      );
    }

    const leadId = payload.leadId?.trim();
    if (!leadId) {
      throw new Error('leadId is required to process browser inspection job');
    }

    const lead = await this.client.lead.findUnique({
      where: { id: leadId },
      include: { sources: true, contacts: true },
    });

    if (!lead) {
      throw new Error(`Lead not found: ${leadId}`);
    }

    const targetUrl = resolveTargetUrl(lead, payload);
    // DNS is re-resolved and private/loopback targets are rejected before a
    // real browser is allowed to navigate.
    await this.ssrfGuard.assertSafeUrl(targetUrl);

    const now = context.now ?? new Date();
    const bullmqJobId =
      payload.bullmqJobId?.trim() || buildBrowserInspectJobId(leadId, now);
    const searchJobId =
      payload.searchJobId?.trim() || (await this.resolveSearchJobId(leadId));
    // There is no dedicated browser `JobType`; inspection extends website
    // verification, so runs are tracked under CHECK_WEBSITES.
    const tracking: JobRunTracking | null = searchJobId
      ? { searchJobId, bullmqJobId }
      : null;

    if (tracking) {
      await this.jobRunService.markStarted({
        searchJobId: tracking.searchJobId,
        jobType: JobType.CHECK_WEBSITES,
        bullmqJobId: tracking.bullmqJobId,
        attemptNumber: context.attemptNumber,
        now,
      });
    }

    try {
      const startedAt = Date.now();
      const snapshot = await this.inspector.capture(targetUrl, {
        timeoutMs: payload.timeoutMs,
      });
      const durationMs = Date.now() - startedAt;

      const evidence = this.buildEvidence(lead, snapshot, durationMs, now);

      await this.client.leadSource.create({
        data: {
          leadId: lead.id,
          provider: BROWSER_INSPECTION_PROVIDER,
          sourceUrl: snapshot.finalUrl,
          metadata: evidence.metadata,
          collectedAt: now,
        },
      });

      if (tracking) {
        await this.jobRunService.markCompleted({
          searchJobId: tracking.searchJobId,
          bullmqJobId: tracking.bullmqJobId,
          now,
        });
      }

      await context.reportProgress?.(100);

      return {
        leadId,
        searchJobId: tracking?.searchJobId ?? null,
        requestedUrl: snapshot.requestedUrl,
        finalUrl: snapshot.finalUrl,
        title: snapshot.title.trim() || null,
        httpStatus: snapshot.httpStatus,
        renderedTextLength: evidence.renderedTextLength,
        likelyJavaScriptRendered: evidence.likelyJavaScriptRendered,
        businessNameMentioned: evidence.businessNameMentioned,
        contacts: evidence.contacts,
        evidenceRecorded: true,
      };
    } catch (error) {
      if (tracking) {
        await this.jobRunService.markFailed({
          searchJobId: tracking.searchJobId,
          bullmqJobId: tracking.bullmqJobId,
          error,
          now,
        });
      }

      throw error;
    }
  }

  private buildEvidence(
    lead: BrowserInspectLead,
    snapshot: BrowserPageSnapshot,
    durationMs: number,
    now: Date
  ): {
    metadata: Prisma.InputJsonValue;
    renderedTextLength: number;
    likelyJavaScriptRendered: boolean;
    businessNameMentioned: boolean;
    contacts: BrowserInspectContact[];
  } {
    const renderedText = snapshot.renderedText
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_RENDERED_TEXT_CHARS);
    const initialTextLength = stripHtmlToText(snapshot.initialHtml).length;
    const renderedTextLength = renderedText.length;
    // A page whose server HTML is an empty shell but whose DOM carries real
    // text was rendered by JavaScript.
    const likelyJavaScriptRendered =
      renderedTextLength >= MIN_RENDERED_TEXT_CHARS &&
      initialTextLength <
        Math.max(MIN_RENDERED_TEXT_CHARS, renderedTextLength * 0.5);

    const normalizedName = lead.businessName.replace(/\s+/g, ' ').toLowerCase();
    const businessNameMentioned =
      normalizedName.length > 0 &&
      renderedText.toLowerCase().includes(normalizedName);

    const extracted = this.extractContacts(snapshot, now);
    const contacts: BrowserInspectContact[] = extracted.contacts
      .slice(0, MAX_CONTACTS)
      .map(contact => ({
        type: contact.type,
        value: contact.value,
        foundIn: contact.foundIn,
      }));

    const metadata: Prisma.InputJsonValue = {
      requestedUrl: snapshot.requestedUrl,
      finalUrl: snapshot.finalUrl,
      httpStatus: snapshot.httpStatus,
      title: snapshot.title.trim() || null,
      metaDescription: snapshot.metaDescription,
      textSnippet: renderedText.slice(0, MAX_TEXT_SNIPPET_CHARS),
      renderedTextLength,
      initialHtmlTextLength: initialTextLength,
      likelyJavaScriptRendered,
      businessNameMentioned,
      // Prisma's JSON input type does not model plain interface arrays.
      contacts: contacts as unknown as Prisma.InputJsonValue,
      durationMs,
      inspectedAt: now.toISOString(),
    };

    return {
      metadata,
      renderedTextLength,
      likelyJavaScriptRendered,
      businessNameMentioned,
      contacts,
    };
  }

  private extractContacts(
    snapshot: BrowserPageSnapshot,
    now: Date
  ): ContactExtractionResult {
    return this.contactExtractor.extract({
      sourceUrl: snapshot.finalUrl,
      html: snapshot.renderedHtml,
      text: snapshot.renderedText,
      metaContents: [snapshot.title, snapshot.metaDescription],
      now,
    });
  }

  private async resolveSearchJobId(leadId: string): Promise<string | null> {
    const link = await this.client.searchJobLead.findFirst({
      where: { leadId },
      orderBy: { discoveredAt: 'asc' },
      select: { searchJobId: true },
    });

    return link?.searchJobId ?? null;
  }
}

export function createBrowserInspectWorker(
  connection: ConnectionOptions,
  deps: BrowserInspectProcessorDependencies = {},
  concurrency = 1
): Worker<BrowserInspectJobPayload, BrowserInspectProcessorResult> {
  const processor = new BrowserInspectProcessor(deps);

  return new Worker<BrowserInspectJobPayload, BrowserInspectProcessorResult>(
    WORKER_QUEUES.BROWSER_INSPECT,
    async (job: Job<BrowserInspectJobPayload>) =>
      processor.process(job.data, {
        attemptNumber: job.attemptsMade + 1,
        reportProgress: async progress => {
          await job.updateProgress(progress);
        },
      }),
    {
      connection,
      concurrency,
    }
  );
}
