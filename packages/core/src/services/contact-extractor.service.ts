import { ContactType, normalizeBdPhone } from '@dokanmela/shared';

export const MAX_CONTACT_EVIDENCE_LENGTH = 120;

/**
 * Where a contact value was observed. WhatsApp and tel/mailto links are
 * recorded with their own origin so the persistence layer can attribute the
 * contact to the exact public surface that exposed it.
 */
export type ContactFoundIn =
  | 'PAGE_TEXT'
  | 'META'
  | 'TEL_LINK'
  | 'MAILTO_LINK'
  | 'WHATSAPP_LINK'
  | 'PLACES';

export type ExtractedContactType =
  ContactType.PHONE | ContactType.EMAIL | ContactType.WHATSAPP;

export interface ExtractedContact {
  type: ExtractedContactType;
  /** Normalized E.164 phone or lowercased RFC 5322 email address. */
  value: string;
  /** Mandatory public source URL for attribution. */
  sourceUrl: string;
  extractedAt: Date;
  foundIn: ContactFoundIn;
  evidence: string | null;
}

export interface ContactPlacesInput {
  internationalPhoneNumber?: string | null;
  nationalPhoneNumber?: string | null;
  /** Public source for the Places record; defaults to the page source URL. */
  sourceUrl?: string | null;
}

export interface ContactExtractionInput {
  /** Public page URL that exposed the contacts (mandatory attribution). */
  sourceUrl: string;
  /** Raw HTML from the public page. Scripts/styles are ignored. */
  html?: string | null;
  /** Pre-extracted visible page text, when the caller already has it. */
  text?: string | null;
  /** Meta descriptions/titles to scan as plain text. */
  metaContents?: readonly (string | null | undefined)[];
  /** Google Places details, which expose a normalized phone number. */
  places?: ContactPlacesInput | null;
  /** Deterministic extraction timestamp; defaults to now. */
  now?: Date;
}

export interface ContactExtractionResult {
  sourceUrl: string;
  extractedAt: Date;
  contacts: ExtractedContact[];
  phones: ExtractedContact[];
  emails: ExtractedContact[];
  whatsapp: ExtractedContact[];
}

/**
 * Practical RFC 5322 subset: dot-atom local part, DNS labels, and an
 * alphabetic TLD. The full specification allows comments and quoted strings,
 * which no public business page uses and which invite false positives.
 */
const EMAIL_CANDIDATE_PATTERN =
  /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

const LOCAL_PART_PATTERN = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;

const DOMAIN_LABEL_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

const TLD_PATTERN = /^[A-Za-z]{2,24}$/;

/**
 * Numeric extensions that follow an `@` in user-facing markup (for example
 * `logo@2x.png`) are asset references, not email addresses.
 */
const BLOCKED_EMAIL_TLDS: ReadonlySet<string> = new Set([
  'css',
  'eot',
  'gif',
  'ico',
  'jpeg',
  'jpg',
  'js',
  'map',
  'pdf',
  'png',
  'svg',
  'ttf',
  'webp',
  'woff',
  'woff2',
]);

const RESERVED_EMAIL_TLDS: ReadonlySet<string> = new Set([
  'example',
  'invalid',
  'localhost',
  'test',
]);

const PLACEHOLDER_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'domain.com',
  'email.com',
  'example.com',
  'example.edu',
  'example.net',
  'example.org',
  'guerrillamail.com',
  'mailinator.com',
  'mydomain.com',
  'mysite.com',
  'placeholder.com',
  'sample.com',
  'site.com',
  'tempmail.com',
  'test.com',
  'test.net',
  'test.org',
  'website.com',
  'your-domain.com',
  'yourdomain.com',
  'yoursite.com',
]);

const PLACEHOLDER_LOCAL_PARTS: ReadonlySet<string> = new Set([
  'email',
  'example',
  'first.last',
  'firstname',
  'firstname.lastname',
  'jane.doe',
  'john.doe',
  'lastname',
  'name',
  'sample',
  'someone',
  'test',
  'user',
  'username',
  'your-email',
  'your.email',
  'your.name',
  'youremail',
  'yourname',
]);

/** System mailboxes are valid addresses but never outreach contacts. */
const NON_ACTIONABLE_LOCAL_PARTS: ReadonlySet<string> = new Set([
  'do-not-reply',
  'donotreply',
  'mailer-daemon',
  'no-reply',
  'noreply',
]);

const PHONE_CANDIDATE_PATTERN =
  /(?<![\d০-৯])(?:\+|[0০]{2})?(?:[8৮]{2}[0০]|[0০])?[\s().-]*[1-9১-৯](?:[\s().-]*[\d০-৯]){9}(?![\d০-৯])/g;

const TEL_LINK_PATTERN = /\btel:([+0-9()\s.\-০-৯]{6,30})/gi;

const MAILTO_LINK_PATTERN = /\bmailto:([^"'\s<>]+)/gi;

const WHATSAPP_LINK_PATTERN =
  /\b(?:https?:\/\/)?(?:wa\.me\/|api\.whatsapp\.com\/send\?phone=|whatsapp:\/\/send\?phone=)([+0-9A-Fa-f()%\s.\-%০-৯]{6,40})/gi;

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
};

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&#(\d+);/g, (match, decimal: string) => {
      const code = Number.parseInt(decimal, 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    })
    .replace(/&([a-z]+);/gi, (match, name: string) => {
      return HTML_ENTITY_MAP[name.toLowerCase()] ?? match;
    });
}

/**
 * Removes non-visible markup before scanning for contacts. Scripts, styles,
 * comments, and templates are dropped entirely; block elements become
 * whitespace so adjacent text does not fuse into a single token.
 */
function stripHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|td)>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function shorten(value: string): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();

  return collapsed.length <= MAX_CONTACT_EVIDENCE_LENGTH
    ? collapsed
    : `${collapsed.slice(0, MAX_CONTACT_EVIDENCE_LENGTH - 1).trimEnd()}…`;
}

function buildEvidence(
  text: string,
  index: number,
  length: number
): string | null {
  if (text.length === 0) {
    return null;
  }

  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + length + 40);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';

  return shorten(
    `${prefix}${text.slice(start, end).replace(/\s+/g, ' ').trim()}${suffix}`
  );
}

/**
 * Validates an email using a practical RFC 5322 subset with explicit length
 * limits (local ≤ 64, total ≤ 254, domain ≤ 255). Asset names and reserved
 * TLDs are rejected so `logo@2x.png` never becomes a contact.
 */
export function isValidEmail(value: string): boolean {
  const email = value.trim();

  if (!email || email.length > 254) {
    return false;
  }

  const atIndex = email.lastIndexOf('@');

  if (atIndex <= 0 || atIndex !== email.indexOf('@')) {
    return false;
  }

  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);

  if (
    !local ||
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !LOCAL_PART_PATTERN.test(local)
  ) {
    return false;
  }

  if (!domain || domain.length > 255) {
    return false;
  }

  const labels = domain.split('.');

  if (
    labels.length < 2 ||
    labels.some(label => !DOMAIN_LABEL_PATTERN.test(label))
  ) {
    return false;
  }

  const tld = labels[labels.length - 1].toLowerCase();

  return (
    TLD_PATTERN.test(tld) &&
    !BLOCKED_EMAIL_TLDS.has(tld) &&
    !RESERVED_EMAIL_TLDS.has(tld)
  );
}

/**
 * Detects template, disposable, reserved-domain, and non-actionable system
 * mailboxes that must never be stored as business contacts.
 */
export function isPlaceholderEmail(value: string): boolean {
  const email = value.trim().toLowerCase();
  const atIndex = email.lastIndexOf('@');

  if (atIndex <= 0) {
    return false;
  }

  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);

  return (
    NON_ACTIONABLE_LOCAL_PARTS.has(local) ||
    PLACEHOLDER_LOCAL_PARTS.has(local) ||
    PLACEHOLDER_EMAIL_DOMAINS.has(domain)
  );
}

/**
 * Lowercases and canonicalizes an email, returning `null` when it is invalid,
 * a placeholder, or a non-actionable system address.
 */
export function normalizeEmail(value: string): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  let email = safeDecode(value)
    .trim()
    .replace(/^[.,;:<>()[\]"']+/, '')
    .replace(/[.,;:<>()[\]"']+$/, '');

  const atIndex = email.lastIndexOf('@');

  if (atIndex > 0) {
    const local = email.slice(0, atIndex).replace(/^\.+|\.+$/g, '');
    email = `${local}${email.slice(atIndex)}`;
  }

  email = email.toLowerCase();

  if (!isValidEmail(email) || isPlaceholderEmail(email)) {
    return null;
  }

  return email;
}

type ContactStore = Map<string, ExtractedContact>;

function addContact(
  store: ContactStore,
  type: ExtractedContactType,
  value: string,
  sourceUrl: string,
  extractedAt: Date,
  foundIn: ContactFoundIn,
  evidence: string | null
): void {
  const key = `${type}:${value}`;

  if (store.has(key)) {
    return;
  }

  store.set(key, {
    type,
    value,
    sourceUrl,
    extractedAt,
    foundIn,
    evidence,
  });
}

function collectEmailMatches(
  store: ContactStore,
  text: string,
  foundIn: ContactFoundIn,
  sourceUrl: string,
  extractedAt: Date
): void {
  for (const match of text.matchAll(EMAIL_CANDIDATE_PATTERN)) {
    const email = normalizeEmail(match[0]);

    if (!email) {
      continue;
    }

    addContact(
      store,
      ContactType.EMAIL,
      email,
      sourceUrl,
      extractedAt,
      foundIn,
      buildEvidence(text, match.index ?? 0, match[0].length)
    );
  }
}

function collectPhoneMatches(
  store: ContactStore,
  text: string,
  foundIn: ContactFoundIn,
  sourceUrl: string,
  extractedAt: Date
): string[] {
  const normalized: string[] = [];

  for (const match of text.matchAll(PHONE_CANDIDATE_PATTERN)) {
    const phone = normalizeBdPhone(match[0]);

    if (!phone) {
      continue;
    }

    normalized.push(phone);
    addContact(
      store,
      ContactType.PHONE,
      phone,
      sourceUrl,
      extractedAt,
      foundIn,
      buildEvidence(text, match.index ?? 0, match[0].length)
    );
  }

  return normalized;
}

/**
 * Masks emails and URLs with spaces (preserving string length and therefore
 * match offsets) so digit runs inside addresses or paths are not mistaken for
 * phone numbers.
 */
function maskEmailsAndUrls(text: string): string {
  return text
    .replace(EMAIL_CANDIDATE_PATTERN, match => ' '.repeat(match.length))
    .replace(/https?:\/\/[^\s"'<>]+/gi, match => ' '.repeat(match.length))
    .replace(/\bwww\.[^\s"'<>]+/gi, match => ' '.repeat(match.length));
}

function normalizeSourceUrl(value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';

  if (!trimmed) {
    throw new Error(
      'A public source URL is required to attribute extracted contacts'
    );
  }

  let url: URL;

  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(
      `The contact source URL is not a valid absolute URL: ${trimmed}`
    );
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(
      `The contact source URL must use http(s): ${url.toString()}`
    );
  }

  return url.toString();
}

/**
 * Extracts public business phones and emails from page text, meta tags,
 * tel/mailto/WhatsApp links, and Google Places details.
 *
 * Emails are validated against a practical RFC 5322 subset and placeholder or
 * system addresses are dropped. Bangladeshi phones are normalized to E.164
 * (`+8801XXXXXXXXX`) and deduplicated per contact type. Every contact carries
 * the mandatory source URL and extraction timestamp for later persistence.
 */
export class ContactExtractorService {
  extract(input: ContactExtractionInput): ContactExtractionResult {
    const sourceUrl = normalizeSourceUrl(input.sourceUrl);
    const extractedAt = input.now ?? new Date();
    const html = typeof input.html === 'string' ? input.html : '';
    const store: ContactStore = new Map();

    const visibleText = [
      html ? stripHtml(html) : '',
      typeof input.text === 'string' ? input.text.trim() : '',
    ]
      .filter(Boolean)
      .join('\n');
    const metaText = (input.metaContents ?? [])
      .filter((value): value is string => typeof value === 'string')
      .map(value => decodeHtmlEntities(value).replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');

    // 1. Visible page text: the primary evidence surface.
    collectEmailMatches(
      store,
      visibleText,
      'PAGE_TEXT',
      sourceUrl,
      extractedAt
    );
    collectPhoneMatches(
      store,
      maskEmailsAndUrls(visibleText),
      'PAGE_TEXT',
      sourceUrl,
      extractedAt
    );

    // 2. Meta descriptions/titles are scanned as plain text.
    collectEmailMatches(store, metaText, 'META', sourceUrl, extractedAt);
    collectPhoneMatches(
      store,
      maskEmailsAndUrls(metaText),
      'META',
      sourceUrl,
      extractedAt
    );

    // 3. Explicit link attributes capture values that may not be visible.
    const whatsappNumbers: ExtractedContact[] = [];

    if (html) {
      for (const match of html.matchAll(TEL_LINK_PATTERN)) {
        const phone = normalizeBdPhone(match[1]);

        if (!phone) {
          continue;
        }

        addContact(
          store,
          ContactType.PHONE,
          phone,
          sourceUrl,
          extractedAt,
          'TEL_LINK',
          shorten(match[0])
        );
      }

      for (const match of html.matchAll(MAILTO_LINK_PATTERN)) {
        const mailtoValue = match[1].split('?')[0];

        for (const recipient of mailtoValue.split(/[,;]/)) {
          const email = normalizeEmail(recipient);

          if (!email) {
            continue;
          }

          addContact(
            store,
            ContactType.EMAIL,
            email,
            sourceUrl,
            extractedAt,
            'MAILTO_LINK',
            shorten(`mailto:${recipient}`)
          );
        }
      }

      for (const match of html.matchAll(WHATSAPP_LINK_PATTERN)) {
        const phone = normalizeBdPhone(safeDecode(match[1]));

        if (!phone) {
          continue;
        }

        whatsappNumbers.push({
          type: ContactType.WHATSAPP,
          value: phone,
          sourceUrl,
          extractedAt,
          foundIn: 'WHATSAPP_LINK',
          evidence: shorten(match[0]),
        });
      }
    }

    // 4. Google Places details expose a verified phone number.
    const places = input.places;

    if (places) {
      const placesSourceUrl = places.sourceUrl
        ? normalizeSourceUrl(places.sourceUrl)
        : sourceUrl;

      for (const rawPhone of [
        places.internationalPhoneNumber,
        places.nationalPhoneNumber,
      ]) {
        const phone = normalizeBdPhone(rawPhone);

        if (!phone) {
          continue;
        }

        addContact(
          store,
          ContactType.PHONE,
          phone,
          placesSourceUrl,
          extractedAt,
          'PLACES',
          shorten(`Google Places phone number: ${rawPhone?.trim() ?? ''}`)
        );
      }
    }

    // 5. WhatsApp numbers are recorded as both a reachable phone and a
    //    WhatsApp channel so scoring and outreach can use either.
    for (const whatsapp of whatsappNumbers) {
      addContact(
        store,
        ContactType.PHONE,
        whatsapp.value,
        whatsapp.sourceUrl,
        extractedAt,
        'WHATSAPP_LINK',
        whatsapp.evidence
      );
      addContact(
        store,
        ContactType.WHATSAPP,
        whatsapp.value,
        whatsapp.sourceUrl,
        extractedAt,
        'WHATSAPP_LINK',
        whatsapp.evidence
      );
    }

    const contacts = [...store.values()];

    return {
      sourceUrl,
      extractedAt,
      contacts,
      phones: contacts.filter(contact => contact.type === ContactType.PHONE),
      emails: contacts.filter(contact => contact.type === ContactType.EMAIL),
      whatsapp: contacts.filter(
        contact => contact.type === ContactType.WHATSAPP
      ),
    };
  }
}
