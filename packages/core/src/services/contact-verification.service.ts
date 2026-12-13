import type { LeadContact, Prisma, PrismaClient } from '@dokanmela/db';
import {
  ContactType,
  VerificationStatus,
  prisma as defaultPrisma,
} from '@dokanmela/db';
import { normalizeBdPhone } from '@dokanmela/shared';
import { normalizeEmail } from './contact-extractor.service.js';

export const CONTACT_TYPES: readonly ContactType[] = Object.values(ContactType);

export const DEFAULT_CONTACT_VERIFICATION_STATUS =
  VerificationStatus.UNVERIFIED;

export interface RecordLeadContactInput {
  leadId: string;
  type: ContactType;
  /** Raw value; normalized per type before persistence. */
  value: string;
  /** Mandatory public source URL that exposed the contact. */
  sourceUrl: string;
  /** Extraction timestamp; defaults to now. */
  extractedAt?: Date;
  /** Verification state; defaults to UNVERIFIED. */
  verificationStatus?: VerificationStatus;
}

export interface SetContactVerificationStatusInput {
  leadId: string;
  type: ContactType;
  value: string;
  verificationStatus: VerificationStatus;
}

interface PreparedContact {
  leadId: string;
  type: ContactType;
  value: string;
  sourceUrl: string;
  extractedAt: Date;
  verificationStatus: VerificationStatus;
  /** True when the caller explicitly supplied a verification status. */
  explicitStatus: boolean;
}

function normalizeId(value: string, label: string): string {
  const normalized = typeof value === 'string' ? value.trim() : '';

  if (!normalized) {
    throw new Error(`A lead ${label} is required to log a lead contact`);
  }

  return normalized;
}

/**
 * Accepts only absolute http(s) URLs so every persisted contact has a real,
 * auditable public source. Attribution is never optional.
 */
export function normalizeContactSourceUrl(value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';

  if (!trimmed) {
    throw new Error('A public source URL is required to log a lead contact');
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

function normalizeTimestamp(value: Date | undefined): Date {
  if (value === undefined) {
    return new Date();
  }

  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error('The contact extraction timestamp must be a valid Date');
  }

  return value;
}

function assertContactType(value: ContactType): ContactType {
  if (!(CONTACT_TYPES as readonly string[]).includes(value)) {
    throw new Error(`Unsupported contact type: ${String(value)}`);
  }

  return value;
}

function assertVerificationStatus(
  value: VerificationStatus
): VerificationStatus {
  if (
    !(Object.values(VerificationStatus) as readonly string[]).includes(value)
  ) {
    throw new Error(`Unsupported verification status: ${String(value)}`);
  }

  return value;
}

/**
 * Normalizes a contact value to the canonical persisted form:
 *
 * - PHONE / WHATSAPP → E.164 (`+8801XXXXXXXXX`)
 * - EMAIL → lowercased, RFC 5322-validated, placeholder-free address
 * - CONTACT_PAGE → absolute http(s) URL
 *
 * Throws instead of persisting a value that cannot be safely verified.
 */
export function normalizeContactValue(
  type: ContactType,
  value: string
): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';

  if (!trimmed) {
    throw new Error(`A ${type} contact value is required`);
  }

  switch (type) {
    case ContactType.PHONE:
    case ContactType.WHATSAPP: {
      const phone = normalizeBdPhone(trimmed);

      if (!phone) {
        throw new Error(
          `The ${type} value must be a valid Bangladeshi phone number: ${trimmed}`
        );
      }

      return phone;
    }
    case ContactType.EMAIL: {
      const email = normalizeEmail(trimmed);

      if (!email) {
        throw new Error(
          `The EMAIL value must be a valid, actionable email address: ${trimmed}`
        );
      }

      return email;
    }
    case ContactType.CONTACT_PAGE: {
      let url: URL;

      try {
        url = new URL(trimmed);
      } catch {
        throw new Error(
          `The CONTACT_PAGE value must be a valid absolute URL: ${trimmed}`
        );
      }

      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(
          `The CONTACT_PAGE value must use http(s): ${url.toString()}`
        );
      }

      return url.toString();
    }
    default:
      throw new Error(`Unsupported contact type: ${String(type)}`);
  }
}

/**
 * Persists `LeadContact` records with mandatory attribution.
 *
 * Every write requires a public `sourceUrl`, records an `extractedAt`
 * timestamp, and stores a normalized `ContactType` enum value. Records are
 * upserted on the schema's `(leadId, type, value)` unique key, so re-running
 * extraction refreshes provenance instead of creating duplicates. A verified
 * status is never downgraded by a re-extraction unless the caller explicitly
 * supplies a new status.
 */
export class ContactVerificationService {
  constructor(private readonly client: PrismaClient = defaultPrisma) {}

  async recordContact(input: RecordLeadContactInput): Promise<LeadContact> {
    return this.persist(this.prepare(input));
  }

  async recordContacts(
    inputs: readonly RecordLeadContactInput[]
  ): Promise<LeadContact[]> {
    const prepared: PreparedContact[] = [];
    const seen = new Set<string>();

    for (const input of inputs) {
      const contact = this.prepare(input);
      const key = `${contact.leadId}:${contact.type}:${contact.value}`;

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);
      prepared.push(contact);
    }

    const results: LeadContact[] = [];

    for (const contact of prepared) {
      results.push(await this.persist(contact));
    }

    return results;
  }

  async setVerificationStatus(
    input: SetContactVerificationStatusInput
  ): Promise<LeadContact> {
    const leadId = normalizeId(input.leadId, 'ID');
    const type = assertContactType(input.type);
    const value = normalizeContactValue(type, input.value);
    const verificationStatus = assertVerificationStatus(
      input.verificationStatus
    );

    return this.client.leadContact.update({
      where: {
        leadId_type_value: {
          leadId,
          type,
          value,
        },
      },
      data: { verificationStatus },
    });
  }

  async getContactsForLead(leadId: string): Promise<LeadContact[]> {
    const id = normalizeId(leadId, 'ID');

    return this.client.leadContact.findMany({
      where: { leadId: id },
      orderBy: [{ type: 'asc' }, { extractedAt: 'asc' }],
    });
  }

  private prepare(input: RecordLeadContactInput): PreparedContact {
    const leadId = normalizeId(input.leadId, 'ID');
    const type = assertContactType(input.type);
    const value = normalizeContactValue(type, input.value);
    const sourceUrl = normalizeContactSourceUrl(input.sourceUrl);
    const extractedAt = normalizeTimestamp(input.extractedAt);
    const explicitStatus = input.verificationStatus !== undefined;
    const verificationStatus =
      input.verificationStatus === undefined
        ? DEFAULT_CONTACT_VERIFICATION_STATUS
        : assertVerificationStatus(input.verificationStatus);

    return {
      leadId,
      type,
      value,
      sourceUrl,
      extractedAt,
      verificationStatus,
      explicitStatus,
    };
  }

  private persist(contact: PreparedContact): Promise<LeadContact> {
    const update: Prisma.LeadContactUpdateInput = {
      sourceUrl: contact.sourceUrl,
      extractedAt: contact.extractedAt,
    };

    if (contact.explicitStatus) {
      update.verificationStatus = contact.verificationStatus;
    }

    return this.client.leadContact.upsert({
      where: {
        leadId_type_value: {
          leadId: contact.leadId,
          type: contact.type,
          value: contact.value,
        },
      },
      create: {
        leadId: contact.leadId,
        type: contact.type,
        value: contact.value,
        sourceUrl: contact.sourceUrl,
        extractedAt: contact.extractedAt,
        verificationStatus: contact.verificationStatus,
      },
      update,
    });
  }
}
