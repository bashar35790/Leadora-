import type { ProviderQuota } from '../../services/provider-quota.service.js';
import type {
  WebSearchCandidateLink,
  WebSearchInput,
  WebSearchProvider,
  WebSearchResult,
  WebSearchResultItem,
} from './search.interface.js';

export const BRAVE_SEARCH_PROVIDER_NAME = 'BRAVE_SEARCH';

export const BRAVE_SEARCH_WEB_ENDPOINT =
  'https://api.search.brave.com/res/v1/web/search';

const DEFAULT_COUNT = 20;
const MAX_COUNT = 20;
const DEFAULT_COUNTRY = 'bd';
const DEFAULT_SEARCH_LANGUAGE = 'en';
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 8000;
const DEFAULT_MIN_REQUEST_INTERVAL_MS = 1000;

const URL_PATTERN =
  /(?:https?:\/\/)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,})(?::\d{2,5})?(?:\/[^\s"'<>()]*)?/gi;

const FACEBOOK_HOSTS = new Set(['facebook.com', 'fb.com', 'fb.me', 'fb.watch']);

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export interface BraveWebResult {
  title?: string;
  url?: string;
  description?: string;
}

export interface BraveSearchPayload {
  web?: {
    results?: BraveWebResult[];
  };
  query?: {
    original?: string;
  };
}

export interface BraveSearchRequestOptions {
  apiKey: string;
  endpoint?: string;
  country?: string;
  language?: string;
}

export interface BraveSearchRequest {
  url: string;
  headers: Record<string, string>;
}

export interface BraveSearchProviderOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  endpoint?: string;
  country?: string;
  language?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  minRequestIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  quota?: ProviderQuota | null;
}

export class BraveSearchError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'BraveSearchError';
    this.status = status;
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function clampBraveSearchCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_COUNT;
  }

  return Math.min(Math.max(Math.trunc(value), 1), MAX_COUNT);
}

export function isFacebookDomain(hostname: string): boolean {
  const normalized = hostname
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');

  for (const host of FACEBOOK_HOSTS) {
    if (normalized === host || normalized.endsWith(`.${host}`)) {
      return true;
    }
  }

  return false;
}

function decodeEntity(entity: string): string {
  if (entity.startsWith('#x') || entity.startsWith('#X')) {
    const codePoint = Number.parseInt(entity.slice(2), 16);
    return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : '';
  }

  if (entity.startsWith('#')) {
    const codePoint = Number.parseInt(entity.slice(1), 10);
    return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : '';
  }

  return HTML_ENTITY_MAP[entity.toLowerCase()] ?? '';
}

export function cleanBraveText(value: string | null | undefined): string {
  if (!value) {
    return '';
  }

  return value
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (_match, entity: string) =>
      decodeEntity(entity)
    )
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function trimTrailingPunctuation(value: string): string {
  return value.replace(/[.,;:!?)\]}>'"]+$/, '');
}

function normalizeCandidate(rawValue: string): WebSearchCandidateLink | null {
  const trimmed = trimTrailingPunctuation(rawValue.trim());

  if (!trimmed || trimmed.includes('@')) {
    return null;
  }

  const withProtocol = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  let parsed: URL;

  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  const domain = hostname.replace(/^www\./, '');

  if (!domain.includes('.')) {
    return null;
  }

  parsed.hash = '';

  return {
    url: parsed.toString(),
    domain,
    isFacebook: isFacebookDomain(hostname),
  };
}

export function extractCandidateLinks(text: string): WebSearchCandidateLink[] {
  const candidates: WebSearchCandidateLink[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(URL_PATTERN)) {
    const rawValue = match[0];
    const start = match.index ?? 0;

    if (start > 0 && text[start - 1] === '@') {
      continue;
    }

    const candidate = normalizeCandidate(rawValue);

    if (!candidate || seen.has(candidate.url)) {
      continue;
    }

    seen.add(candidate.url);
    candidates.push(candidate);
  }

  return candidates;
}

function collectCandidates(
  resultUrl: string | null,
  text: string
): WebSearchCandidateLink[] {
  const candidates: WebSearchCandidateLink[] = [];
  const seen = new Set<string>();

  const add = (candidate: WebSearchCandidateLink | null): void => {
    if (!candidate || seen.has(candidate.url)) {
      return;
    }

    seen.add(candidate.url);
    candidates.push(candidate);
  };

  if (resultUrl) {
    add(normalizeCandidate(resultUrl));
  }

  for (const candidate of extractCandidateLinks(text)) {
    add(candidate);
  }

  return candidates;
}

export function parseBraveSearchResponse(
  payload: BraveSearchPayload
): WebSearchResultItem[] {
  const rawResults = payload.web?.results ?? [];

  return rawResults.flatMap<WebSearchResultItem>(result => {
    const rawUrl = typeof result.url === 'string' ? result.url.trim() : '';
    const title = cleanBraveText(result.title);
    const description = cleanBraveText(result.description);
    const primary = rawUrl ? normalizeCandidate(rawUrl) : null;
    const url = primary?.url ?? rawUrl;

    if (!url) {
      return [];
    }

    return [
      {
        title,
        url,
        description: description || null,
        snippet: description || null,
        domain: primary?.domain ?? null,
        isFacebook: primary?.isFacebook ?? false,
        candidates: collectCandidates(rawUrl, `${title} ${description}`.trim()),
      },
    ];
  });
}

export function buildBraveSearchRequest(
  input: WebSearchInput,
  options: BraveSearchRequestOptions
): BraveSearchRequest {
  const query = input.query?.trim();

  if (!query) {
    throw new Error('A search query is required for Brave Search');
  }

  const url = new URL(options.endpoint ?? BRAVE_SEARCH_WEB_ENDPOINT);
  url.searchParams.set('q', query);
  url.searchParams.set('count', String(clampBraveSearchCount(input.count)));
  url.searchParams.set(
    'country',
    (input.country ?? options.country ?? DEFAULT_COUNTRY).trim().toLowerCase()
  );
  url.searchParams.set(
    'search_lang',
    (input.language ?? options.language ?? DEFAULT_SEARCH_LANGUAGE)
      .trim()
      .toLowerCase()
  );

  return {
    url: url.toString(),
    headers: {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip',
      'X-Subscription-Token': options.apiKey,
    },
  };
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) {
    return null;
  }

  const seconds = Number(value);

  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1000);
  }

  const timestamp = Date.parse(value);

  if (!Number.isNaN(timestamp)) {
    return Math.max(0, timestamp - now);
  }

  return null;
}

export class BraveSearchProvider implements WebSearchProvider {
  readonly name = BRAVE_SEARCH_PROVIDER_NAME;

  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly endpoint: string;
  private readonly country: string;
  private readonly language: string;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly minRequestIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly quota: ProviderQuota | null;

  private lastRequestAt = 0;
  private rateLimitChain: Promise<void> = Promise.resolve();

  constructor(options: BraveSearchProviderOptions) {
    const apiKey = options.apiKey?.trim();

    if (!apiKey) {
      throw new Error('Brave Search API key is required');
    }

    this.apiKey = apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.endpoint = options.endpoint ?? BRAVE_SEARCH_WEB_ENDPOINT;
    this.country = options.country ?? DEFAULT_COUNTRY;
    this.language = options.language ?? DEFAULT_SEARCH_LANGUAGE;
    this.maxRetries = Math.max(options.maxRetries ?? DEFAULT_MAX_RETRIES, 0);
    this.baseDelayMs = Math.max(
      options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS,
      0
    );
    this.maxDelayMs = Math.max(
      options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
      this.baseDelayMs
    );
    this.minRequestIntervalMs = Math.max(
      options.minRequestIntervalMs ?? DEFAULT_MIN_REQUEST_INTERVAL_MS,
      0
    );
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
    this.quota = options.quota ?? null;
  }

  async search(input: WebSearchInput): Promise<WebSearchResult> {
    const request = buildBraveSearchRequest(input, {
      apiKey: this.apiKey,
      endpoint: this.endpoint,
      country: this.country,
      language: this.language,
    });

    const payload = await this.executeWithBackoff(request);
    const results = payload ? parseBraveSearchResponse(payload) : [];

    return {
      provider: this.name,
      query: input.query,
      results,
      fetchedAt: new Date(),
      metadata: {
        provider: this.name,
        requestedCount: clampBraveSearchCount(input.count),
        resultCount: results.length,
        skipped: payload === null,
        skippedReason: payload === null ? 'QUOTA_EXHAUSTED' : null,
      },
    };
  }

  private async executeWithBackoff(
    request: BraveSearchRequest
  ): Promise<BraveSearchPayload | null> {
    let attempt = 0;

    for (;;) {
      if (this.quota) {
        const quotaResult = await this.quota.consume(this.name);
        if (!quotaResult.allowed) {
          return null;
        }
      }

      await this.applyRateLimit();

      let response: Response;

      try {
        response = await this.fetchImpl(request.url, {
          method: 'GET',
          headers: request.headers,
        });
      } catch {
        if (attempt >= this.maxRetries) {
          throw new BraveSearchError(
            'Brave Search request failed due to a network error',
            0
          );
        }

        await this.sleep(this.backoffDelay(attempt));
        attempt += 1;
        continue;
      }

      if (response.ok) {
        try {
          return (await response.json()) as BraveSearchPayload;
        } catch {
          throw new BraveSearchError(
            'Brave Search returned an invalid JSON response',
            response.status
          );
        }
      }

      await response.text().catch(() => '');

      if (!isRetryableStatus(response.status) || attempt >= this.maxRetries) {
        throw new BraveSearchError(
          `Brave Search request failed with status ${response.status}`,
          response.status
        );
      }

      const retryAfter =
        parseRetryAfter(response.headers.get('retry-after'), this.now()) ??
        this.backoffDelay(attempt);

      await this.sleep(retryAfter);
      attempt += 1;
    }
  }

  private backoffDelay(attempt: number): number {
    return Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** attempt);
  }

  private async applyRateLimit(): Promise<void> {
    const run = this.rateLimitChain.then(async () => {
      const waitMs =
        this.lastRequestAt + this.minRequestIntervalMs - this.now();

      if (waitMs > 0) {
        await this.sleep(waitMs);
      }

      this.lastRequestAt = this.now();
    });

    this.rateLimitChain = run.catch(() => {});

    await run;
  }
}
