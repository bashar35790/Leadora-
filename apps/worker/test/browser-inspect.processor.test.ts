import { describe, it, expect, vi, beforeEach } from 'vitest';
import { JobStatus, JobType, type PrismaClient } from '@dokanmela/db';
import {
  BROWSER_INSPECTION_PROVIDER,
  BrowserInspectProcessor,
  type BrowserPageSnapshot,
} from '../src/processors/browser-inspect.processor.js';
import { JobRunService } from '../src/services/job-run.service.js';

const NOW = new Date('2026-12-13T14:00:00.000Z');
const LEAD_ID = 'lead-1';
const SEARCH_JOB_ID = 'search-job-1';
const FACEBOOK_URL = 'https://facebook.com/rongdhonu';
const WEBSITE_URL = 'https://rongdhonu.example';

const LONG_RENDERED_TEXT = [
  'Rongdhonu Boutique — traditional panjabi, sharee and three-piece collections.',
  'Eid collection now available. Order via inbox with cash on delivery across Dhaka.',
  'Open Saturday to Thursday, 10am to 9pm. Call or message us for wholesale pricing.',
  'Follow our page for new arrivals every week.',
].join(' ');

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: LEAD_ID,
    businessName: 'Rongdhonu Boutique',
    normalizedName: 'rongdhonu boutique',
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    city: 'Dhaka',
    facebookUrl: FACEBOOK_URL,
    websiteUrl: WEBSITE_URL,
    sources: [{ id: 'source-1', sourceUrl: FACEBOOK_URL }],
    contacts: [{ id: 'contact-1', sourceUrl: FACEBOOK_URL }],
    ...overrides,
  };
}

function makeSnapshot(
  overrides: Partial<BrowserPageSnapshot> = {}
): BrowserPageSnapshot {
  return {
    requestedUrl: FACEBOOK_URL,
    finalUrl: 'https://www.facebook.com/rongdhonu',
    httpStatus: 200,
    title: 'Rongdhonu Boutique | Facebook',
    metaDescription: 'Traditional apparel in Dhaka.',
    initialHtml:
      '<html><head><title>Rongdhonu Boutique</title></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
    renderedHtml:
      '<html><body><h1>Rongdhonu Boutique</h1><p>Eid collection of panjabi and sharee.</p>' +
      '<a href="tel:+8801799000111">Call</a>' +
      '<a href="mailto:hello@rongdhonu.com.bd">Email</a></body></html>',
    renderedText: LONG_RENDERED_TEXT,
    ...overrides,
  };
}

function createMockPrisma(
  options: {
    lead?: Record<string, unknown> | null;
    searchJobLead?: Record<string, unknown> | null;
  } = {}
) {
  const lead = options.lead === undefined ? makeLead() : options.lead;

  const client = {
    lead: {
      findUnique: vi.fn(async () => lead),
    },
    leadSource: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'source-1',
        ...args.data,
      })),
    },
    searchJobLead: {
      findFirst: vi.fn(async () =>
        options.searchJobLead === undefined
          ? { searchJobId: SEARCH_JOB_ID }
          : options.searchJobLead
      ),
    },
    jobRun: {
      upsert: vi.fn(async (args: { create: unknown }) => ({
        id: 'run-1',
        ...(args.create as Record<string, unknown>),
      })),
      update: vi.fn(async (args: { data: unknown }) => ({
        id: 'run-1',
        ...(args.data as Record<string, unknown>),
      })),
    },
  } as unknown as PrismaClient;

  return { client, lead };
}

function createProcessor(
  client: PrismaClient,
  capture: ReturnType<typeof vi.fn>,
  overrides: Record<string, unknown> = {}
) {
  return new BrowserInspectProcessor({
    client,
    enabled: true,
    inspector: { capture } as never,
    ssrfGuard: {
      assertSafeUrl: vi.fn(async () => ({
        url: new URL(FACEBOOK_URL),
        hostname: 'facebook.com',
        addresses: ['157.240.1.1'],
      })),
    } as never,
    jobRunService: new JobRunService(client),
    ...overrides,
  });
}

describe('BrowserInspectProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the lead landing page and records BROWSER_INSPECTION evidence', async () => {
    const { client } = createMockPrisma();
    const capture = vi.fn(async () => makeSnapshot());
    const processor = createProcessor(client, capture);

    const result = await processor.process(
      { leadId: LEAD_ID, searchJobId: SEARCH_JOB_ID },
      { attemptNumber: 1, now: NOW }
    );

    expect(capture).toHaveBeenCalledWith(FACEBOOK_URL, {
      timeoutMs: undefined,
    });

    expect(client.leadSource.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leadId: LEAD_ID,
          provider: BROWSER_INSPECTION_PROVIDER,
          sourceUrl: 'https://www.facebook.com/rongdhonu',
          collectedAt: NOW,
          metadata: expect.objectContaining({
            requestedUrl: FACEBOOK_URL,
            finalUrl: 'https://www.facebook.com/rongdhonu',
            httpStatus: 200,
            title: 'Rongdhonu Boutique | Facebook',
            likelyJavaScriptRendered: true,
            businessNameMentioned: true,
            renderedTextLength: LONG_RENDERED_TEXT.length,
            contacts: expect.arrayContaining([
              expect.objectContaining({
                type: 'PHONE',
                value: '+8801799000111',
                foundIn: 'TEL_LINK',
              }),
              expect.objectContaining({
                type: 'EMAIL',
                value: 'hello@rongdhonu.com.bd',
                foundIn: 'MAILTO_LINK',
              }),
            ]),
          }),
        }),
      })
    );

    expect(client.jobRun.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          searchJobId: SEARCH_JOB_ID,
          jobType: JobType.CHECK_WEBSITES,
          status: JobStatus.ACTIVE,
        }),
      })
    );
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: JobStatus.COMPLETED }),
      })
    );

    expect(result).toMatchObject({
      leadId: LEAD_ID,
      searchJobId: SEARCH_JOB_ID,
      requestedUrl: FACEBOOK_URL,
      finalUrl: 'https://www.facebook.com/rongdhonu',
      title: 'Rongdhonu Boutique | Facebook',
      httpStatus: 200,
      likelyJavaScriptRendered: true,
      businessNameMentioned: true,
      evidenceRecorded: true,
    });
  });

  it('falls back to the website URL when the lead has no Facebook page', async () => {
    const { client } = createMockPrisma({
      lead: makeLead({ facebookUrl: null }),
    });
    const capture = vi.fn(async () =>
      makeSnapshot({
        requestedUrl: WEBSITE_URL,
        finalUrl: WEBSITE_URL,
        initialHtml:
          '<html><body><h1>Rongdhonu Boutique</h1><p>Traditional apparel.</p></body></html>',
        renderedHtml:
          '<html><body><h1>Rongdhonu Boutique</h1><p>Traditional apparel.</p></body></html>',
        renderedText: 'Rongdhonu Boutique Traditional apparel.',
      })
    );
    const processor = createProcessor(client, capture);

    const result = await processor.process({ leadId: LEAD_ID }, { now: NOW });

    expect(capture).toHaveBeenCalledWith(WEBSITE_URL, expect.any(Object));
    // Server-rendered markup already contains the text, so this page is not
    // JavaScript-dependent.
    expect(result.likelyJavaScriptRendered).toBe(false);
  });

  it('honours an explicit website target', async () => {
    const { client } = createMockPrisma();
    const capture = vi.fn(async () =>
      makeSnapshot({ requestedUrl: WEBSITE_URL, finalUrl: WEBSITE_URL })
    );
    const processor = createProcessor(client, capture);

    await processor.process(
      { leadId: LEAD_ID, target: 'website' },
      { now: NOW }
    );

    expect(capture).toHaveBeenCalledWith(WEBSITE_URL, expect.any(Object));
  });

  it('refuses to render a URL that is not attributed to the lead', async () => {
    const { client } = createMockPrisma();
    const capture = vi.fn(async () => makeSnapshot());
    const processor = createProcessor(client, capture);

    await expect(
      processor.process(
        { leadId: LEAD_ID, url: 'https://attacker.example/private' },
        { now: NOW }
      )
    ).rejects.toThrow(/not attributed to lead/i);

    expect(capture).not.toHaveBeenCalled();
    expect(client.leadSource.create).not.toHaveBeenCalled();
  });

  it('rejects a lead with no public URL', async () => {
    const { client } = createMockPrisma({
      lead: makeLead({ facebookUrl: null, websiteUrl: null, sources: [] }),
    });
    const capture = vi.fn(async () => makeSnapshot());
    const processor = createProcessor(client, capture);

    await expect(
      processor.process({ leadId: LEAD_ID }, { now: NOW })
    ).rejects.toThrow(/no public URL/i);

    expect(capture).not.toHaveBeenCalled();
  });

  it('skips the browser entirely when inspection is disabled', async () => {
    const { client } = createMockPrisma();
    const capture = vi.fn(async () => makeSnapshot());
    const processor = new BrowserInspectProcessor({
      client,
      enabled: false,
      inspector: { capture } as never,
      jobRunService: new JobRunService(client),
    });

    await expect(
      processor.process({ leadId: LEAD_ID }, { now: NOW })
    ).rejects.toThrow(/disabled/i);

    expect(capture).not.toHaveBeenCalled();
    expect(client.lead.findUnique).not.toHaveBeenCalled();
  });

  it('marks the JobRun as FAILED and skips evidence when rendering fails', async () => {
    const { client } = createMockPrisma();
    const capture = vi.fn(async () => {
      throw new Error('Navigation timeout');
    });
    const processor = createProcessor(client, capture);

    await expect(
      processor.process(
        { leadId: LEAD_ID, searchJobId: SEARCH_JOB_ID },
        { now: NOW }
      )
    ).rejects.toThrow('Navigation timeout');

    expect(client.leadSource.create).not.toHaveBeenCalled();
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: JobStatus.FAILED,
          errorMessage: 'Navigation timeout',
        }),
      })
    );
  });
});
