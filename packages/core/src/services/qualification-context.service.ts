import type {
  AiQualification,
  LeadContact,
  LeadSource,
  Prisma,
} from '@dokanmela/db';
import { ContactType, VerificationStatus } from '@dokanmela/shared';
import type {
  AiQualificationLeadContext,
  OutreachLanguage,
} from '../providers/ai/ai.interface.js';
import { MAX_AI_EVIDENCE_CHARS } from './ai-qualification.service.js';

/** Metadata keys that carry identifiers or control flags, not public evidence. */
const NON_EVIDENCE_METADATA_KEYS = new Set([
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
]);

const MAX_EVIDENCE_VALUE_CHARS = 1500;
const MAX_METADATA_DEPTH = 3;

const FACEBOOK_HOST_PATTERN = /(^|\.)facebook\.com$|(^|\.)fb\.com$/i;
const FACEBOOK_PROVIDER_PATTERN = /FACEBOOK|META/i;

/** A persisted lead with the relations needed to build AI qualification input. */
export type LeadQualificationContextRecord = Prisma.LeadGetPayload<{
  include: {
    contacts: true;
    sources: true;
    aiQualification: true;
  };
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildSourceUrls(source: LeadSource): string[] {
  return [source.sourceUrl].filter(
    (value): value is string => typeof value === 'string' && value.length > 0
  );
}

function isFacebookSource(source: LeadSource): boolean {
  if (FACEBOOK_PROVIDER_PATTERN.test(source.provider)) {
    return true;
  }

  return buildSourceUrls(source).some(value => {
    try {
      return FACEBOOK_HOST_PATTERN.test(new URL(value).hostname);
    } catch {
      return false;
    }
  });
}

/** Collects readable string values from a source's JSON metadata. */
export function collectMetadataText(
  value: unknown,
  depth = 0,
  seen = new Set<string>()
): string[] {
  if (depth > MAX_METADATA_DEPTH || seen.size > 200) {
    return [];
  }

  if (typeof value === 'string') {
    const text = value.replace(/\s+/g, ' ').trim();

    if (!text || seen.has(text)) {
      return [];
    }

    seen.add(text);
    return [text.slice(0, MAX_EVIDENCE_VALUE_CHARS)];
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? [String(value)] : [];
  }

  if (Array.isArray(value)) {
    return value.flatMap(entry => collectMetadataText(entry, depth + 1, seen));
  }

  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, entry]) =>
      NON_EVIDENCE_METADATA_KEYS.has(key)
        ? []
        : collectMetadataText(entry, depth + 1, seen)
    );
  }

  return [];
}

/** Joins source metadata into a bounded public-evidence text block. */
export function buildEvidenceText(sources: readonly LeadSource[]): string {
  const seen = new Set<string>();
  const segments: string[] = [];
  let length = 0;

  for (const source of sources) {
    for (const text of collectMetadataText(source.metadata)) {
      if (seen.has(text)) {
        continue;
      }

      seen.add(text);

      if (length + text.length > MAX_AI_EVIDENCE_CHARS) {
        return segments.join('\n');
      }

      segments.push(text);
      length += text.length + 1;
    }
  }

  return segments.join('\n');
}

function pickContact(
  contacts: readonly LeadContact[],
  types: readonly string[]
): string | null {
  const candidates = contacts.filter(contact => types.includes(contact.type));

  if (candidates.length === 0) {
    return null;
  }

  const verified = candidates.find(
    contact => contact.verificationStatus === 'VERIFIED'
  );
  const value = (verified ?? candidates[0]).value.trim();

  return value.length > 0 ? value : null;
}

/**
 * Builds the AI qualification context from persisted lead relations.
 *
 * Facebook and non-Facebook sources are separated so the model can cite the
 * correct public surface for each evidence snippet.
 */
export function buildQualificationLeadContext(
  lead: LeadQualificationContextRecord
): AiQualificationLeadContext {
  const facebookSources = lead.sources.filter(isFacebookSource);
  const websiteSources = lead.sources.filter(
    source => !isFacebookSource(source)
  );

  return {
    businessName: lead.businessName,
    category: lead.category,
    location: lead.location,
    city: lead.city,
    facebookUrl: lead.facebookUrl,
    websiteUrl: lead.websiteUrl,
    facebookEvidence: buildEvidenceText(facebookSources),
    websiteEvidence: buildEvidenceText(websiteSources),
    contactPhone:
      lead.normalizedPhone?.trim() ||
      pickContact(lead.contacts, [ContactType.PHONE, ContactType.WHATSAPP]),
    contactEmail: pickContact(lead.contacts, [ContactType.EMAIL]),
  };
}

export function hasValidContactType(
  contacts: readonly LeadContact[],
  types: readonly string[]
): boolean {
  return contacts.some(
    contact =>
      types.includes(contact.type) &&
      contact.verificationStatus !== VerificationStatus.INVALID
  );
}

/** True when a public phone/WhatsApp contact survives invalid-contact filtering. */
export function hasValidPublicPhone(
  lead: LeadQualificationContextRecord
): boolean {
  if (
    hasValidContactType(lead.contacts, [
      ContactType.PHONE,
      ContactType.WHATSAPP,
    ])
  ) {
    return true;
  }

  const phone = lead.normalizedPhone?.trim();
  if (!phone) {
    return false;
  }

  return !lead.contacts.some(
    contact =>
      contact.type === ContactType.PHONE &&
      contact.value.trim() === phone &&
      contact.verificationStatus === VerificationStatus.INVALID
  );
}

/** True when a public email contact survives invalid-contact filtering. */
export function hasValidPublicEmail(
  lead: LeadQualificationContextRecord
): boolean {
  return hasValidContactType(lead.contacts, [ContactType.EMAIL]);
}

/**
 * Resolves the outreach language in priority order: explicit request, the
 * lead's previous qualification, the persisted setting, then Bangla.
 */
export function resolveOutreachLanguage(
  requested: OutreachLanguage | undefined,
  existing: Pick<AiQualification, 'outreachLanguage'> | null,
  settingValue: string | null | undefined
): OutreachLanguage {
  if (requested) {
    return requested;
  }

  if (
    existing?.outreachLanguage === 'bn' ||
    existing?.outreachLanguage === 'en'
  ) {
    return existing.outreachLanguage;
  }

  if (settingValue === 'bn' || settingValue === 'en') {
    return settingValue;
  }

  return 'bn';
}
