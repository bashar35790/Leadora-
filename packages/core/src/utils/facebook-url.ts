export const FACEBOOK_CANONICAL_ORIGIN = 'https://facebook.com';

const FACEBOOK_HOSTS = new Set([
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'web.facebook.com',
  'business.facebook.com',
  'touch.facebook.com',
  'mbasic.facebook.com',
  'free.facebook.com',
  'fb.com',
  'www.fb.com',
  'm.fb.com',
  'fb.me',
  'www.fb.me',
]);

const RESERVED_SEGMENTS = new Set([
  'about',
  'ads',
  'bookmarks',
  'business',
  'checkpoint',
  'connect',
  'developers',
  'dialog',
  'events',
  'friends',
  'fundraisers',
  'gaming',
  'groups',
  'hashtag',
  'help',
  'home.php',
  'index.php',
  'legal',
  'live',
  'login',
  'login.php',
  'marketplace',
  'media',
  'memories',
  'messages',
  'notes',
  'notifications',
  'oauth',
  'permalink.php',
  'photo',
  'photo.php',
  'plugins',
  'policies',
  'privacy',
  'questions',
  'r.php',
  'recover',
  'reel',
  'reels',
  'saved',
  'search',
  'settings',
  'share',
  'share.php',
  'sharer',
  'sharer.php',
  'stories',
  'story.php',
  'terms',
  'video.php',
  'watch',
]);

const PAGE_PREFIXES = new Set(['pages', 'people', 'pg']);

const IDENTIFIER_PATTERN = /^[a-z0-9._-]+$/i;

function normalizeHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, '');
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeIdentifier(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }

  const decoded = safeDecode(value).trim();

  if (!decoded || /^\.+$/.test(decoded) || !IDENTIFIER_PATTERN.test(decoded)) {
    return null;
  }

  return decoded.toLowerCase();
}

function parseUrl(value: string): URL | null {
  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  const withProtocol = trimmed.startsWith('//')
    ? `https:${trimmed}`
    : /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;

  try {
    return new URL(withProtocol);
  } catch {
    return null;
  }
}

function findNumericSegment(segments: string[]): string | null {
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    if (/^\d+$/.test(segments[index])) {
      return segments[index];
    }
  }

  return null;
}

export function isFacebookHost(hostname: string | null | undefined): boolean {
  if (!hostname) {
    return false;
  }

  return FACEBOOK_HOSTS.has(normalizeHost(hostname));
}

/**
 * Extracts the stable page identifier (username slug or numeric page ID) from
 * a Facebook URL. Returns `null` when the input is not a Facebook page URL or
 * points at a non-page route such as a share dialog or login screen.
 */
export function extractFacebookPageIdentifier(
  input: string | null | undefined
): string | null {
  if (!input || typeof input !== 'string') {
    return null;
  }

  const url = parseUrl(input);

  if (!url) {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return null;
  }

  if (!isFacebookHost(url.hostname)) {
    return null;
  }

  const segments = url.pathname
    .replace(/\/+/g, '/')
    .split('/')
    .filter(Boolean)
    .map(segment => safeDecode(segment));

  if (segments.length === 0) {
    return null;
  }

  const first = segments[0].toLowerCase();

  if (first === 'profile.php') {
    return normalizeIdentifier(url.searchParams.get('id'));
  }

  if (RESERVED_SEGMENTS.has(first)) {
    return null;
  }

  if (PAGE_PREFIXES.has(first)) {
    const numeric = findNumericSegment(segments);

    if (numeric) {
      return normalizeIdentifier(numeric);
    }

    return normalizeIdentifier(segments[1]);
  }

  return normalizeIdentifier(segments[0]);
}

/**
 * Normalizes any supported Facebook URL form into the canonical
 * `https://facebook.com/<slug-or-id>` representation.
 */
export function canonicalizeFacebookUrl(
  input: string | null | undefined
): string | null {
  const identifier = extractFacebookPageIdentifier(input);

  if (!identifier) {
    return null;
  }

  return `${FACEBOOK_CANONICAL_ORIGIN}/${identifier}`;
}
