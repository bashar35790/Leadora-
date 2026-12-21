import {
  PARKED_DOMAIN_KEYWORDS,
  WebsiteStatus,
  normalizeBusinessName,
} from '@dokanmela/shared';
import { SsrfError } from '../utils/ssrf-guard.js';
import {
  DomainClassifierService,
  type DomainCategory,
  type DomainClassification,
  type DomainPlatform,
} from './domain-classifier.service.js';
import {
  SafeHttpService,
  type SafeHttpProbeOptions,
  type SafeHttpProbeResult,
} from './safe-http.service.js';
import {
  cacheService,
  CACHE_KEYS,
  CACHE_TTL,
  type CachedWebsiteCheck,
} from './cache.service.js';

export const MAX_EVIDENCE_SNIPPET_LENGTH = 280;

export const IDENTITY_MATCH_THRESHOLD = 0.6;

/**
 * Descriptors that appear in most business names but do not identify a brand.
 * They are ignored when comparing a business name against a page title so that
 * "Rongdhonu Boutique" still matches a site titled "Rongdhonu".
 */
export const GENERIC_BUSINESS_NAME_TOKENS: ReadonlySet<string> = new Set([
  'and',
  'bangladesh',
  'bd',
  'boutique',
  'brand',
  'clothing',
  'co',
  'company',
  'enterprise',
  'enterprises',
  'fashion',
  'house',
  'limited',
  'ltd',
  'official',
  'online',
  'shop',
  'store',
  'the',
  'traders',
  'trading',
]);

const META_TAG_KEYS: ReadonlySet<string> = new Set([
  'application-name',
  'description',
  'keywords',
  'og:description',
  'og:site_name',
  'og:title',
  'twitter:description',
  'twitter:title',
]);

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

const META_TAG_PATTERN = /<meta\b[^>]*>/gi;

const META_ATTRIBUTE_PATTERN =
  /([a-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

const TITLE_PATTERN = /<title\b[^>]*>([\s\S]*?)<\/title>/i;

/**
 * Classifies a website candidate into one of the three persisted
 * `WebsiteStatus` values:
 *
 * - `HAS_WEBSITE`: an independent, public, branded site was verified.
 * - `NO_WEBSITE_FOUND`: no candidate exists, only social/marketplace links
 *   exist, DNS does not resolve, or the domain is parked.
 * - `UNKNOWN`: a candidate exists but could not be verified (timeout, network
 *   error, HTTP error, SSRF block, or identity mismatch).
 */
export type WebsiteCheckReason =
  | 'VERIFIED_BRANDED_SITE'
  | 'NO_CANDIDATE'
  | 'SOCIAL_OR_MARKETPLACE_ONLY'
  | 'DNS_NOT_FOUND'
  | 'PARKED_DOMAIN'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'TOO_MANY_REDIRECTS'
  | 'SSRF_BLOCKED'
  | 'INVALID_URL'
  | 'NON_HTML_RESPONSE'
  | 'MISSING_TITLE'
  | 'IDENTITY_MISMATCH'
  | 'PROBE_ERROR';

export interface WebsiteCheckInput {
  businessName: string;
  /** Primary candidate website URL discovered through a provider. */
  candidateUrl?: string | null;
  /** Additional candidate URLs, evaluated in order after `candidateUrl`. */
  candidateUrls?: readonly (string | null | undefined)[];
  /** Deterministic timestamp for the check; defaults to now. */
  now?: Date;
  /** Bypass cache and force fresh check. */
  refresh?: boolean;
}

export interface WebsiteCandidateCheck {
  candidateUrl: string;
  category: DomainCategory;
  platform: DomainPlatform | null;
  profileIdentifier: string | null;
  status: WebsiteStatus;
  reason: WebsiteCheckReason;
  finalUrl: string | null;
  normalizedDomain: string | null;
  httpStatus: number | null;
  contentType: string | null;
  title: string | null;
  snippet: string | null;
  matchedBusinessTokens: string[];
  missingBusinessTokens: string[];
  redirects: number;
  durationMs: number | null;
  checkedAt: Date;
  error: string | null;
}

export interface WebsiteCheckResult {
  businessName: string;
  status: WebsiteStatus;
  reason: WebsiteCheckReason;
  /** Verified independent website URL. `null` unless `HAS_WEBSITE`. */
  websiteUrl: string | null;
  /** Verified naked domain. `null` unless `HAS_WEBSITE`. */
  normalizedDomain: string | null;
  checkedAt: Date;
  /** Short, human-readable evidence for persistence on the lead/source. */
  evidenceSnippet: string | null;
  /** Final URL used for the evidence, including failed candidates. */
  evidenceUrl: string | null;
  candidates: WebsiteCandidateCheck[];
}

export interface WebsiteProbe {
  probe(
    input: string | URL,
    options?: SafeHttpProbeOptions
  ): Promise<SafeHttpProbeResult>;
}

export interface WebsiteDomainClassifier {
  classify(input: string | null | undefined): DomainClassification;
}

export interface WebsiteCheckerServiceOptions {
  http?: WebsiteProbe;
  classifier?: WebsiteDomainClassifier;
}

export interface BusinessIdentityMatch {
  matches: boolean;
  matchedTokens: string[];
  missingTokens: string[];
  ratio: number;
  normalizedName: string;
  normalizedHaystack: string;
}

function shorten(value: string, max = MAX_EVIDENCE_SNIPPET_LENGTH): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();

  return collapsed.length <= max
    ? collapsed
    : `${collapsed.slice(0, max - 1).trimEnd()}…`;
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _match;
    })
    .replace(/&#(\d+);/g, (_match, decimal: string) => {
      const code = Number.parseInt(decimal, 10);
      return code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _match;
    })
    .replace(/&([a-z]+);/gi, (match, name: string) => {
      return HTML_ENTITY_MAP[name.toLowerCase()] ?? match;
    });
}

function toPlainText(value: string): string {
  return decodeHtmlEntities(
    value
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractHtmlTitle(html: string): string | null {
  const match = html.match(TITLE_PATTERN);

  if (!match) {
    return null;
  }

  const title = toPlainText(match[1]);

  return title ? title : null;
}

export function extractHtmlMetaContents(html: string): string[] {
  const values: string[] = [];

  for (const tag of html.match(META_TAG_PATTERN) ?? []) {
    const attributes: Record<string, string> = {};

    for (const match of tag.matchAll(META_ATTRIBUTE_PATTERN)) {
      attributes[match[1].toLowerCase()] = decodeHtmlEntities(
        match[2] ?? match[3] ?? match[4] ?? ''
      );
    }

    const name = (
      attributes.name ??
      attributes.property ??
      attributes['http-equiv'] ??
      ''
    ).toLowerCase();

    if (!META_TAG_KEYS.has(name)) {
      continue;
    }

    const content = toPlainText(attributes.content ?? '');

    if (content) {
      values.push(content);
    }
  }

  return values;
}

export function findParkedDomainKeyword(
  text: string
): { keyword: string; index: number } | null {
  const haystack = text.toLowerCase();

  for (const keyword of PARKED_DOMAIN_KEYWORDS) {
    const index = haystack.indexOf(keyword);

    if (index >= 0) {
      return { keyword, index };
    }
  }

  return null;
}

function buildParkedSnippet(
  text: string,
  index: number,
  keyword: string
): string {
  const start = Math.max(0, index - 80);
  const end = Math.min(text.length, index + keyword.length + 120);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';

  return shorten(
    `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`
  );
}

function isHtmlProbe(probe: SafeHttpProbeResult): boolean {
  const contentType = probe.contentType?.toLowerCase() ?? '';
  const body = probe.body ?? '';

  if (contentType.includes('html') || contentType.includes('xhtml')) {
    return true;
  }

  if (
    contentType.startsWith('image/') ||
    contentType.includes('pdf') ||
    contentType.includes('json') ||
    contentType.includes('xml') ||
    contentType.startsWith('audio/') ||
    contentType.startsWith('video/')
  ) {
    return false;
  }

  return /<html[\s>]|<title[\s>]/i.test(body);
}

/**
 * Compares a business name against the page title and meta tags.
 *
 * Generic descriptors ("boutique", "fashion", "ltd") are ignored. A match
 * requires either the full normalized name or at least 60% of the remaining
 * distinctive tokens. The result exposes matched/missing tokens so the
 * evidence recorded on a lead explains why a site was accepted or rejected.
 */
export function matchBusinessIdentity(
  businessName: string,
  title: string | null,
  metaContents: readonly string[]
): BusinessIdentityMatch {
  const normalizedName = normalizeBusinessName(businessName);
  const normalizedHaystack = normalizeBusinessName(
    [title, ...metaContents].filter(Boolean).join(' ')
  );
  const nameTokens = normalizedName.split(' ').filter(Boolean);
  const distinctiveTokens = nameTokens.filter(
    token => token.length >= 2 && !GENERIC_BUSINESS_NAME_TOKENS.has(token)
  );
  const tokens = distinctiveTokens.length > 0 ? distinctiveTokens : nameTokens;
  const haystackTokens = new Set(normalizedHaystack.split(' ').filter(Boolean));
  const matchedTokens = tokens.filter(
    token => haystackTokens.has(token) || normalizedHaystack.includes(token)
  );
  const missingTokens = tokens.filter(token => !matchedTokens.includes(token));
  const ratio = tokens.length > 0 ? matchedTokens.length / tokens.length : 0;
  const exactMatch =
    normalizedName.length > 0 && normalizedHaystack.includes(normalizedName);
  const matches =
    exactMatch ||
    (tokens.length > 0 &&
      matchedTokens.length > 0 &&
      ratio >= IDENTITY_MATCH_THRESHOLD);

  return {
    matches,
    matchedTokens,
    missingTokens,
    ratio,
    normalizedName,
    normalizedHaystack,
  };
}

function isSocialOrMarketplace(classification: DomainClassification): boolean {
  return (
    classification.category === 'SOCIAL' ||
    classification.category === 'MARKETPLACE'
  );
}

function createCandidateEvidence(
  candidateUrl: string,
  classification: DomainClassification,
  checkedAt: Date
): WebsiteCandidateCheck {
  return {
    candidateUrl,
    category: classification.category,
    platform: classification.platform,
    profileIdentifier: classification.profileIdentifier,
    status: WebsiteStatus.UNKNOWN,
    reason: 'PROBE_ERROR',
    finalUrl: classification.url,
    normalizedDomain: classification.domain,
    httpStatus: null,
    contentType: null,
    title: null,
    snippet: null,
    matchedBusinessTokens: [],
    missingBusinessTokens: [],
    redirects: 0,
    durationMs: null,
    checkedAt,
    error: null,
  };
}

export class WebsiteCheckerService {
  private readonly http: WebsiteProbe;
  private readonly classifier: WebsiteDomainClassifier;

  constructor(options: WebsiteCheckerServiceOptions = {}) {
    this.http = options.http ?? new SafeHttpService();
    this.classifier = options.classifier ?? new DomainClassifierService();
  }

  async check(input: WebsiteCheckInput): Promise<WebsiteCheckResult> {
    const businessName = input.businessName?.trim() ?? '';
    const checkedAt = input.now ?? new Date();
    const candidates = this.collectCandidates(input);

    // Only cache when there's a single primary candidate URL
    const primaryCandidate = candidates[0];
    const shouldCache =
      candidates.length === 1 &&
      primaryCandidate !== undefined &&
      !input.refresh;

    if (shouldCache) {
      const cacheKey = CACHE_KEYS.websiteCheck(
        this.classifier.classify(primaryCandidate).domain ?? 'unknown'
      );

      const cached = await cacheService.get<CachedWebsiteCheck>(cacheKey);
      if (cached) {
        return {
          businessName,
          status: cached.status as WebsiteStatus,
          reason: cached.reason as WebsiteCheckReason,
          websiteUrl: cached.websiteUrl,
          normalizedDomain: cached.normalizedDomain,
          checkedAt: new Date(cached.checkedAt),
          evidenceSnippet: cached.evidenceSnippet,
          evidenceUrl: cached.evidenceUrl,
          candidates: [],
        };
      }
    }

    if (candidates.length === 0) {
      return {
        businessName,
        status: WebsiteStatus.NO_WEBSITE_FOUND,
        reason: 'NO_CANDIDATE',
        websiteUrl: null,
        normalizedDomain: null,
        checkedAt,
        evidenceSnippet:
          'No candidate website URL was discovered through configured sources.',
        evidenceUrl: null,
        candidates: [],
      };
    }

    const evidence: WebsiteCandidateCheck[] = [];

    for (const candidate of candidates) {
      evidence.push(
        await this.checkCandidate(candidate, businessName, checkedAt)
      );
    }

    const result = this.aggregate(businessName, evidence, checkedAt);

    // Cache the result for future requests
    if (shouldCache && result.normalizedDomain) {
      const cacheKey = CACHE_KEYS.websiteCheck(result.normalizedDomain);
      await cacheService.set(
        cacheKey,
        {
          status: result.status,
          websiteUrl: result.websiteUrl,
          normalizedDomain: result.normalizedDomain,
          checkedAt: result.checkedAt.toISOString(),
          evidenceUrl: result.evidenceUrl,
          evidenceSnippet: result.evidenceSnippet,
          reason: result.reason,
        },
        CACHE_TTL.WEBSITE_CHECK
      );
    }

    return result;
  }

  private collectCandidates(input: WebsiteCheckInput): string[] {
    const seen = new Set<string>();
    const candidates: string[] = [];
    const values = [input.candidateUrl, ...(input.candidateUrls ?? [])];

    for (const value of values) {
      const candidate = typeof value === 'string' ? value.trim() : '';

      if (!candidate) {
        continue;
      }

      const key = candidate.toLowerCase();

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      candidates.push(candidate);
    }

    return candidates;
  }

  private async checkCandidate(
    candidateUrl: string,
    businessName: string,
    checkedAt: Date
  ): Promise<WebsiteCandidateCheck> {
    const classification = this.classifier.classify(candidateUrl);
    const base = createCandidateEvidence(
      candidateUrl,
      classification,
      checkedAt
    );

    if (classification.category === 'INVALID' || !classification.url) {
      return {
        ...base,
        status: WebsiteStatus.UNKNOWN,
        reason: 'INVALID_URL',
        error: 'The candidate website URL is not a valid http(s) URL',
        snippet: shorten(`Invalid candidate website URL: ${candidateUrl}`),
      };
    }

    if (isSocialOrMarketplace(classification)) {
      return {
        ...base,
        status: WebsiteStatus.NO_WEBSITE_FOUND,
        reason: 'SOCIAL_OR_MARKETPLACE_ONLY',
        snippet: shorten(
          `${classification.platformLabel ?? 'Social platform'} profile link only; not an independent website: ${candidateUrl}`
        ),
      };
    }

    let probe: SafeHttpProbeResult;

    try {
      probe = await this.http.probe(classification.url, { method: 'GET' });
    } catch (error) {
      return this.fromProbeError(base, error);
    }

    return this.classifyProbe(base, probe, businessName);
  }

  private fromProbeError(
    base: WebsiteCandidateCheck,
    error: unknown
  ): WebsiteCandidateCheck {
    if (error instanceof SsrfError) {
      const isDnsFailure =
        error.reason === 'DNS_FAILURE' || error.reason === 'NO_ADDRESSES';
      const isInvalidUrl =
        error.reason === 'INVALID_URL' ||
        error.reason === 'UNSUPPORTED_PROTOCOL';
      const reason: WebsiteCheckReason = isDnsFailure
        ? 'DNS_NOT_FOUND'
        : isInvalidUrl
          ? 'INVALID_URL'
          : 'SSRF_BLOCKED';

      return {
        ...base,
        status: isDnsFailure
          ? WebsiteStatus.NO_WEBSITE_FOUND
          : WebsiteStatus.UNKNOWN,
        reason,
        error: error.message,
        snippet: shorten(error.message),
      };
    }

    const message =
      error instanceof Error ? error.message : 'The website probe failed';

    return {
      ...base,
      status: WebsiteStatus.UNKNOWN,
      reason: 'PROBE_ERROR',
      error: message,
      snippet: shorten(message),
    };
  }

  private classifyProbe(
    base: WebsiteCandidateCheck,
    probe: SafeHttpProbeResult,
    businessName: string
  ): WebsiteCandidateCheck {
    const body = probe.body ?? '';
    const plainText = toPlainText(body);
    const withProbe = {
      ...base,
      finalUrl: probe.finalUrl,
      httpStatus: probe.status,
      contentType: probe.contentType,
      redirects: probe.redirects,
      durationMs: probe.durationMs,
      error: probe.error,
    };

    if (probe.outcome === 'TIMEOUT' || probe.timedOut) {
      return {
        ...withProbe,
        status: WebsiteStatus.UNKNOWN,
        reason: 'TIMEOUT',
        snippet: shorten(
          probe.error ?? `Probe timed out while checking ${probe.finalUrl}`
        ),
      };
    }

    if (probe.outcome === 'NETWORK_ERROR') {
      return {
        ...withProbe,
        status: WebsiteStatus.UNKNOWN,
        reason: 'NETWORK_ERROR',
        snippet: shorten(
          probe.error ?? `Network error while checking ${probe.finalUrl}`
        ),
      };
    }

    if (probe.outcome === 'TOO_MANY_REDIRECTS') {
      return {
        ...withProbe,
        status: WebsiteStatus.UNKNOWN,
        reason: 'TOO_MANY_REDIRECTS',
        snippet: shorten(
          probe.error ?? `Too many redirects while checking ${probe.finalUrl}`
        ),
      };
    }

    const parked = findParkedDomainKeyword(plainText);

    if (parked) {
      return {
        ...withProbe,
        status: WebsiteStatus.NO_WEBSITE_FOUND,
        reason: 'PARKED_DOMAIN',
        title: extractHtmlTitle(body),
        snippet: buildParkedSnippet(plainText, parked.index, parked.keyword),
      };
    }

    const status = probe.status;

    if (status === null || status < 200 || status >= 400) {
      return {
        ...withProbe,
        status: WebsiteStatus.UNKNOWN,
        reason: 'HTTP_ERROR',
        title: extractHtmlTitle(body),
        snippet: shorten(
          probe.error ?? `The website responded with HTTP ${status ?? '?'}`
        ),
      };
    }

    if (!isHtmlProbe(probe)) {
      return {
        ...withProbe,
        status: WebsiteStatus.UNKNOWN,
        reason: 'NON_HTML_RESPONSE',
        snippet: shorten(
          `The candidate did not return an HTML page (content type: ${
            probe.contentType ?? 'unknown'
          })`
        ),
      };
    }

    const title = extractHtmlTitle(body);

    if (!title) {
      return {
        ...withProbe,
        status: WebsiteStatus.UNKNOWN,
        reason: 'MISSING_TITLE',
        snippet: shorten(
          'The candidate returned HTML without a non-empty <title>'
        ),
      };
    }

    const metaContents = extractHtmlMetaContents(body);
    const identity = matchBusinessIdentity(businessName, title, metaContents);
    const description = metaContents[0];
    const snippet = shorten([title, description].filter(Boolean).join(' — '));

    if (!identity.matches) {
      return {
        ...withProbe,
        status: WebsiteStatus.UNKNOWN,
        reason: 'IDENTITY_MISMATCH',
        title,
        snippet,
        matchedBusinessTokens: identity.matchedTokens,
        missingBusinessTokens: identity.missingTokens,
      };
    }

    return {
      ...withProbe,
      status: WebsiteStatus.HAS_WEBSITE,
      reason: 'VERIFIED_BRANDED_SITE',
      title,
      snippet,
      matchedBusinessTokens: identity.matchedTokens,
      missingBusinessTokens: identity.missingTokens,
      normalizedDomain: this.classifier.classify(probe.finalUrl).domain,
    };
  }

  private aggregate(
    businessName: string,
    candidates: WebsiteCandidateCheck[],
    checkedAt: Date
  ): WebsiteCheckResult {
    const verified = candidates.find(
      candidate => candidate.status === WebsiteStatus.HAS_WEBSITE
    );

    if (verified) {
      return {
        businessName,
        status: WebsiteStatus.HAS_WEBSITE,
        reason: verified.reason,
        websiteUrl: verified.finalUrl,
        normalizedDomain: verified.normalizedDomain,
        checkedAt,
        evidenceSnippet: verified.snippet,
        evidenceUrl: verified.finalUrl,
        candidates,
      };
    }

    const unverified = candidates.find(
      candidate => candidate.status === WebsiteStatus.UNKNOWN
    );

    if (unverified) {
      return {
        businessName,
        status: WebsiteStatus.UNKNOWN,
        reason: unverified.reason,
        websiteUrl: null,
        normalizedDomain: null,
        checkedAt,
        evidenceSnippet: unverified.snippet,
        evidenceUrl: unverified.finalUrl ?? unverified.candidateUrl,
        candidates,
      };
    }

    const primary = candidates[0];
    const reason: WebsiteCheckReason = candidates.every(
      candidate => candidate.reason === 'SOCIAL_OR_MARKETPLACE_ONLY'
    )
      ? 'SOCIAL_OR_MARKETPLACE_ONLY'
      : candidates.some(candidate => candidate.reason === 'PARKED_DOMAIN')
        ? 'PARKED_DOMAIN'
        : candidates.some(candidate => candidate.reason === 'DNS_NOT_FOUND')
          ? 'DNS_NOT_FOUND'
          : primary.reason;
    const evidenceCandidate =
      candidates.find(candidate => candidate.reason === reason) ?? primary;

    return {
      businessName,
      status: WebsiteStatus.NO_WEBSITE_FOUND,
      reason,
      websiteUrl: null,
      normalizedDomain: null,
      checkedAt,
      evidenceSnippet: evidenceCandidate.snippet,
      evidenceUrl: evidenceCandidate.finalUrl ?? evidenceCandidate.candidateUrl,
      candidates,
    };
  }
}
