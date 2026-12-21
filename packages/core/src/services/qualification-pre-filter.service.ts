import { createHash } from 'node:crypto';
import type { LeadContact, LeadSource } from '@dokanmela/db';
import { ContactType, VerificationStatus } from '@dokanmela/shared';
import type {
  AiQualificationLeadContext,
  OutreachLanguage,
  QualificationInput,
  QualificationSnippet,
} from '../providers/ai/ai.interface.js';
import { qualificationInputFromLeadContext } from '../providers/ai/qualification-prompt.js';

export type QualificationPreFilterReason =
  'MISSING_FACEBOOK_URL' | 'HAS_WEBSITE' | 'MISSING_PUBLIC_PHONE';

export interface QualificationPreFilterInput {
  facebookUrl?: string | null;
  websiteStatus?: string | null;
  hasPublicPhone?: boolean;
  publicPhone?: string | null;
}

export interface QualificationPreFilterResult {
  eligible: boolean;
  reasons: QualificationPreFilterReason[];
}

/**
 * Deterministic pre-filter. AI qualification is allowed only when:
 * 1. A Facebook URL is present,
 * 2. The lead does not already have an independent website (`websiteStatus != HAS_WEBSITE`), and
 * 3. At least one public phone/WhatsApp contact is available.
 */
export function evaluateQualificationPreFilter(
  input: QualificationPreFilterInput
): QualificationPreFilterResult {
  const reasons: QualificationPreFilterReason[] = [];
  const facebookUrl = (input.facebookUrl ?? '').trim();
  const websiteStatus = (input.websiteStatus ?? '').trim().toUpperCase();
  const hasPhone =
    input.hasPublicPhone === true || Boolean((input.publicPhone ?? '').trim());

  if (!facebookUrl) {
    reasons.push('MISSING_FACEBOOK_URL');
  }
  if (websiteStatus === 'HAS_WEBSITE') {
    reasons.push('HAS_WEBSITE');
  }
  if (!hasPhone) {
    reasons.push('MISSING_PUBLIC_PHONE');
  }

  return { eligible: reasons.length === 0, reasons };
}

const NON_PUBLIC_METADATA_KEYS = new Set([
  'id',
  'externalId',
  'placeId',
  'googlePlaceId',
  'provider',
  'sourceUrl',
  'url',
  'websiteUri',
  'link',
  'ttlDays',
  'collectedAt',
  'refreshAfter',
  'checkedAt',
  'fetchedAt',
  'status',
  'errorCode',
  'configured',
  'verificationStatus',
  'isVerified',
  'userId',
  'requestedBy',
  'internalNotes',
  'notes',
  'activity',
  'latitude',
  'longitude',
  'osmId',
  'osmType',
]);

const MAX_SOURCE_SNIPPET_CHARS = 1500;
const MAX_METADATA_DEPTH = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Extracts only public, text-like metadata values from a source. */
export function collectPublicMetadataText(
  value: unknown,
  depth = 0,
  seen = new Set<string>()
): string[] {
  if (depth > MAX_METADATA_DEPTH || seen.size > 200) {
    return [];
  }
  if (typeof value === 'string') {
    const text = value.replace(/\s+/g, ' ').trim();
    if (!text || /^https?:\/\//i.test(text) || seen.has(text)) {
      return [];
    }
    seen.add(text);
    return [text.slice(0, MAX_SOURCE_SNIPPET_CHARS)];
  }
  if (typeof value === 'number') {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(entry =>
      collectPublicMetadataText(entry, depth + 1, seen)
    );
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, entry]) =>
      NON_PUBLIC_METADATA_KEYS.has(key)
        ? []
        : collectPublicMetadataText(entry, depth + 1, seen)
    );
  }
  return [];
}

function isFacebookUrl(value: string): boolean {
  return /(^|\.)facebook\.com|(^|\.)fb\.com/i.test(value);
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

function pickPublicContact(
  contacts:
    | readonly Pick<LeadContact, 'type' | 'value' | 'verificationStatus'>[]
    | undefined,
  types: readonly string[]
): string | null {
  if (!contacts || contacts.length === 0) {
    return null;
  }
  const valid = contacts.filter(
    contact =>
      types.includes(contact.type) &&
      contact.verificationStatus !== VerificationStatus.INVALID
  );
  const preferred =
    valid.find(
      contact => contact.verificationStatus === VerificationStatus.VERIFIED
    ) ?? valid[0];
  return cleanText(preferred?.value);
}

/** Lead fields allowed into the privacy-safe qualification payload. */
export interface QualificationLeadEvidenceRecord {
  businessName: string;
  category: string;
  location: string;
  city?: string | null;
  facebookUrl?: string | null;
  facebookPageId?: string | null;
  hasActiveFacebook?: boolean;
  websiteUrl?: string | null;
  websiteStatus?: string | null;
  normalizedPhone?: string | null;
  websiteCheckedAt?: Date | null;
  contacts?: readonly Pick<
    LeadContact,
    'type' | 'value' | 'verificationStatus' | 'sourceUrl'
  >[];
  sources?: readonly Pick<
    LeadSource,
    'provider' | 'sourceUrl' | 'metadata' | 'collectedAt'
  >[];
}

/**
 * Builds the privacy-safe qualification payload from persisted lead data.
 *
 * Only public business evidence is copied: whitelisted lead fields, public
 * source snippets, public source URLs, and public business contacts. User
 * records, internal notes, activity history, and internal metadata are never
 * read or serialized into this payload.
 */
export function buildPrivacySafeQualificationInput(
  lead: QualificationLeadEvidenceRecord,
  outreachLanguage: OutreachLanguage
): QualificationInput {
  const publicSnippets: QualificationSnippet[] = [];
  const sourceUrls: string[] = [];
  const seenUrls = new Set<string>();

  const addUrl = (value: string | null | undefined): void => {
    const url = cleanText(value);
    if (url && !seenUrls.has(url)) {
      seenUrls.add(url);
      sourceUrls.push(url);
    }
  };

  addUrl(lead.facebookUrl);
  addUrl(lead.websiteUrl);
  if (lead.facebookPageId?.trim()) {
    addUrl(`https://facebook.com/${lead.facebookPageId.trim()}`);
  }

  for (const source of lead.sources ?? []) {
    addUrl(source.sourceUrl);
    const texts = collectPublicMetadataText(source.metadata);
    if (texts.length > 0) {
      const url = cleanText(source.sourceUrl);
      const isFacebook =
        /FACEBOOK|META/i.test(source.provider) ||
        (url ? isFacebookUrl(url) : false);
      publicSnippets.push({
        source: isFacebook ? 'FACEBOOK' : source.provider || 'PUBLIC',
        text: texts.join(' '),
        sourceUrl: url,
      });
    }
  }

  // Fallback when no source metadata snippets exist: include public URLs only.
  const publicPhone =
    cleanText(lead.normalizedPhone) ??
    pickPublicContact(lead.contacts, [ContactType.PHONE, ContactType.WHATSAPP]);
  const publicEmail = pickPublicContact(lead.contacts, [ContactType.EMAIL]);

  return {
    businessName: (lead.businessName ?? '').trim(),
    category: (lead.category ?? '').trim(),
    location: (lead.location ?? '').trim(),
    city: cleanText(lead.city),
    publicSnippets,
    sourceUrls,
    publicPhone,
    publicEmail,
    outreachLanguage,
  };
}

function canonicalPayload(input: QualificationInput) {
  return {
    businessName: (input.businessName ?? '').trim(),
    category: (input.category ?? '').trim(),
    location: (input.location ?? '').trim(),
    city: cleanText(input.city),
    publicSnippets: (input.publicSnippets ?? []).map(snippet => ({
      source: (snippet.source ?? '').trim(),
      text: (snippet.text ?? '').trim(),
      sourceUrl: cleanText(snippet.sourceUrl) ?? '',
    })),
    sourceUrls: Array.from(
      new Set((input.sourceUrls ?? []).map(url => url.trim()).filter(Boolean))
    ).sort(),
    publicPhone: cleanText(input.publicPhone),
    publicEmail: cleanText(input.publicEmail),
  };
}

/**
 * SHA-256 of the public business evidence. Deterministic key order guarantees
 * unchanged evidence produces the same hash; outreach language is not part of
 * the public evidence hash.
 */
export function computeQualificationEvidenceHash(
  input: QualificationInput | AiQualificationLeadContext
): string {
  const qualificationInput: QualificationInput =
    'publicSnippets' in input && Array.isArray(input.publicSnippets)
      ? input
      : qualificationInputFromLeadContext(input, 'bn');

  return createHash('sha256')
    .update(JSON.stringify(canonicalPayload(qualificationInput)))
    .digest('hex');
}

export function isUnchangedQualificationEvidence(
  existing:
    | { evidenceHash?: string | null; outreachLanguage?: string | null }
    | null
    | undefined,
  evidenceHash: string,
  outreachLanguage: OutreachLanguage,
  force = false
): boolean {
  if (force || !existing) {
    return false;
  }
  if (existing.evidenceHash !== evidenceHash) {
    return false;
  }
  if (
    existing.outreachLanguage &&
    existing.outreachLanguage !== outreachLanguage
  ) {
    return false;
  }
  return true;
}

export class QualificationPreFilterService {
  evaluate(input: QualificationPreFilterInput): QualificationPreFilterResult {
    return evaluateQualificationPreFilter(input);
  }

  buildInput(
    lead: QualificationLeadEvidenceRecord,
    outreachLanguage: OutreachLanguage
  ): QualificationInput {
    return buildPrivacySafeQualificationInput(lead, outreachLanguage);
  }

  computeEvidenceHash(input: QualificationInput): string {
    return computeQualificationEvidenceHash(input);
  }
}
