import { extractFacebookPageIdentifier } from '../utils/facebook-url.js';

export type DomainPlatform =
  'FACEBOOK' | 'INSTAGRAM' | 'TIKTOK' | 'YOUTUBE' | 'DARAZ' | 'BIKROY';

export type DomainPlatformKind = 'SOCIAL' | 'MARKETPLACE';

/**
 * - `SOCIAL`: social network profile hosting (never an independent website).
 * - `MARKETPLACE`: third-party marketplace storefront (never independent).
 * - `INDEPENDENT`: any other public hostname that could be a branded website.
 * - `INVALID`: input could not be parsed as an http(s) URL.
 */
export type DomainCategory =
  'SOCIAL' | 'MARKETPLACE' | 'INDEPENDENT' | 'INVALID';

export interface DomainPlatformDefinition {
  platform: DomainPlatform;
  label: string;
  kind: DomainPlatformKind;
  /** Apex hostnames belonging to the platform. Subdomains also match. */
  hosts: readonly string[];
}

export const DOMAIN_PLATFORMS: readonly DomainPlatformDefinition[] = [
  {
    platform: 'FACEBOOK',
    label: 'Facebook',
    kind: 'SOCIAL',
    hosts: ['facebook.com', 'fb.com', 'fb.me', 'fb.watch'],
  },
  {
    platform: 'INSTAGRAM',
    label: 'Instagram',
    kind: 'SOCIAL',
    hosts: ['instagram.com', 'instagr.am'],
  },
  {
    platform: 'TIKTOK',
    label: 'TikTok',
    kind: 'SOCIAL',
    hosts: ['tiktok.com'],
  },
  {
    platform: 'YOUTUBE',
    label: 'YouTube',
    kind: 'SOCIAL',
    hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  },
  {
    platform: 'DARAZ',
    label: 'Daraz',
    kind: 'MARKETPLACE',
    hosts: [
      'daraz.com.bd',
      'daraz.com.np',
      'daraz.pk',
      'daraz.lk',
      'daraz.com',
    ],
  },
  {
    platform: 'BIKROY',
    label: 'Bikroy',
    kind: 'MARKETPLACE',
    hosts: ['bikroy.com', 'bikroy.com.bd'],
  },
];

export interface DomainClassification {
  /** Trimmed input exactly as supplied by the caller. */
  input: string;
  /** Normalized http(s) URL, or `null` when the input is invalid. */
  url: string | null;
  /** Lowercased hostname without port, trailing dot, or leading `www.` */
  hostname: string | null;
  /**
   * Naked domain used for deduplication. Platform apex (e.g.
   * `daraz.com.bd`) for social/marketplace links, hostname for independent
   * sites.
   */
  domain: string | null;
  category: DomainCategory;
  platform: DomainPlatform | null;
  platformLabel: string | null;
  /** Page handle, channel, store, or member identifier when discoverable. */
  profileIdentifier: string | null;
  isSocialProfile: boolean;
  isMarketplace: boolean;
  isSocialOrMarketplace: boolean;
  isIndependentWebsite: boolean;
}

const IDENTIFIER_PATTERN = /^[\p{L}\p{N}._-]+$/u;

const MAX_IDENTIFIER_LENGTH = 256;

const PROFILE_RESERVED_SEGMENTS: Record<DomainPlatform, ReadonlySet<string>> = {
  FACEBOOK: new Set(),
  INSTAGRAM: new Set([
    'about',
    'accounts',
    'challenge',
    'developer',
    'developers',
    'direct',
    'directory',
    'emails',
    'explore',
    'legal',
    'p',
    'privacy',
    'reel',
    'reels',
    'session',
    'stories',
    'terms',
    'tv',
    'web',
  ]),
  TIKTOK: new Set([
    'about',
    'business',
    'discover',
    'embed',
    'foryou',
    'legal',
    'live',
    'login',
    'music',
    'search',
    'signup',
    'tag',
    'upload',
    'video',
  ]),
  YOUTUBE: new Set([
    'about',
    'account',
    'embed',
    'feed',
    'live',
    'music',
    'playlist',
    'premium',
    'redirect',
    'results',
    'shorts',
    't',
    'watch',
  ]),
  DARAZ: new Set([
    'about',
    'campaign',
    'cart',
    'catalog',
    'checkout',
    'help',
    'login',
    'product',
    'products',
    'promo',
    'signup',
  ]),
  BIKROY: new Set([
    'about',
    'ad',
    'ads',
    'en',
    'help',
    'login',
    'post-ad',
    'privacy',
    'signup',
    'terms',
  ]),
};

const STORE_SEGMENT_MARKERS: Partial<Record<DomainPlatform, string[]>> = {
  DARAZ: ['shop', 'store'],
  BIKROY: ['shops', 'shop', 'member'],
};

function parseUrl(input: string): URL | null {
  const trimmed = input.trim();

  if (!trimmed) {
    return null;
  }

  const withProtocol = trimmed.startsWith('//')
    ? `https:${trimmed}`
    : /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;

  let url: URL;

  try {
    url = new URL(withProtocol);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  return url;
}

function normalizeHostname(value: string): string | null {
  const hostname = value.trim().toLowerCase().replace(/\.$/, '');

  if (!hostname || !hostname.includes('.')) {
    return null;
  }

  const labels = hostname.split('.');

  if (labels.some(label => label.length === 0)) {
    return null;
  }

  return hostname;
}

function stripWww(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeIdentifier(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const decoded = safeDecode(value).trim().replace(/^@/, '');

  if (
    !decoded ||
    decoded.length > MAX_IDENTIFIER_LENGTH ||
    !IDENTIFIER_PATTERN.test(decoded)
  ) {
    return null;
  }

  return decoded.toLowerCase();
}

function getPathSegments(url: URL): string[] {
  return url.pathname.replace(/\/+/g, '/').split('/').filter(Boolean);
}

function findPlatform(hostname: string): {
  definition: DomainPlatformDefinition;
  host: string;
} | null {
  for (const definition of DOMAIN_PLATFORMS) {
    for (const host of definition.hosts) {
      if (hostname === host || hostname.endsWith(`.${host}`)) {
        return { definition, host };
      }
    }
  }

  return null;
}

function findSegmentAfter(
  segments: readonly string[],
  markers: readonly string[]
): string | null {
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = safeDecode(segments[index]).toLowerCase();

    if (markers.includes(segment)) {
      return normalizeIdentifier(segments[index + 1]);
    }
  }

  return null;
}

function extractProfileIdentifier(
  platform: DomainPlatform,
  url: URL
): string | null {
  if (platform === 'FACEBOOK') {
    return extractFacebookPageIdentifier(url.toString());
  }

  const segments = getPathSegments(url);

  if (segments.length === 0) {
    return null;
  }

  const first = normalizeIdentifier(segments[0]);
  const firstLower = safeDecode(segments[0]).toLowerCase();

  if (platform === 'INSTAGRAM' || platform === 'TIKTOK') {
    if (PROFILE_RESERVED_SEGMENTS[platform].has(firstLower)) {
      return null;
    }

    return first;
  }

  if (platform === 'YOUTUBE') {
    if (segments[0].startsWith('@')) {
      return first;
    }

    if (
      (firstLower === 'channel' ||
        firstLower === 'c' ||
        firstLower === 'user') &&
      segments[1]
    ) {
      return normalizeIdentifier(segments[1]);
    }

    return null;
  }

  const markers = STORE_SEGMENT_MARKERS[platform];

  return markers ? findSegmentAfter(segments, markers) : null;
}

function buildInvalidClassification(input: string): DomainClassification {
  return {
    input,
    url: null,
    hostname: null,
    domain: null,
    category: 'INVALID',
    platform: null,
    platformLabel: null,
    profileIdentifier: null,
    isSocialProfile: false,
    isMarketplace: false,
    isSocialOrMarketplace: false,
    isIndependentWebsite: false,
  };
}

/**
 * Classifies a URL as a social platform, marketplace, independent website, or
 * invalid input. Social and marketplace links are cataloged as profile
 * evidence only and must never be treated as a lead's own website.
 */
export function classifyDomain(
  input: string | null | undefined
): DomainClassification {
  const rawInput = typeof input === 'string' ? input.trim() : '';
  const url = parseUrl(rawInput);

  if (!url) {
    return buildInvalidClassification(rawInput);
  }

  const hostname = normalizeHostname(url.hostname);

  if (!hostname) {
    return buildInvalidClassification(rawInput);
  }

  const match = findPlatform(hostname);
  const category: DomainCategory = match
    ? match.definition.kind
    : 'INDEPENDENT';

  return {
    input: rawInput,
    url: url.toString(),
    hostname,
    domain: match ? match.host : stripWww(hostname),
    category,
    platform: match?.definition.platform ?? null,
    platformLabel: match?.definition.label ?? null,
    profileIdentifier: match
      ? extractProfileIdentifier(match.definition.platform, url)
      : null,
    isSocialProfile: category === 'SOCIAL',
    isMarketplace: category === 'MARKETPLACE',
    isSocialOrMarketplace: category === 'SOCIAL' || category === 'MARKETPLACE',
    isIndependentWebsite: category === 'INDEPENDENT',
  };
}

export function isSocialOrMarketplaceUrl(
  input: string | null | undefined
): boolean {
  return classifyDomain(input).isSocialOrMarketplace;
}

export function isIndependentWebsiteUrl(
  input: string | null | undefined
): boolean {
  return classifyDomain(input).isIndependentWebsite;
}

export function normalizeWebsiteDomain(
  input: string | null | undefined
): string | null {
  return classifyDomain(input).domain;
}

export class DomainClassifierService {
  classify(input: string | null | undefined): DomainClassification {
    return classifyDomain(input);
  }

  isSocialOrMarketplace(input: string | null | undefined): boolean {
    return classifyDomain(input).isSocialOrMarketplace;
  }

  isIndependentWebsite(input: string | null | undefined): boolean {
    return classifyDomain(input).isIndependentWebsite;
  }

  normalizeDomain(input: string | null | undefined): string | null {
    return classifyDomain(input).domain;
  }
}
