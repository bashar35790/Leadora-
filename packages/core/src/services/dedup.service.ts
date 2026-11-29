import type { Lead, Prisma, PrismaClient } from '@dokanmela/db';
import { prisma as defaultPrisma } from '@dokanmela/db';
import {
  calculateStringSimilarity,
  normalizeBdPhone,
  normalizeBusinessName,
} from '@dokanmela/shared';

/** Minimum similarity for a fuzzy name + city duplicate match. */
export const FUZZY_MATCH_THRESHOLD = 0.88;

export type DedupMatchReason =
  | 'GOOGLE_PLACE_ID'
  | 'FACEBOOK_URL'
  | 'DOMAIN'
  | 'PHONE'
  | 'FUZZY_NAME_CITY'
  | 'RACE_CONDITION';

export interface DedupSourceCandidate {
  provider: string;
  externalId?: string | null;
  sourceUrl?: string | null;
  metadata?: Record<string, unknown> | null;
  refreshAfter?: Date | null;
}

export interface DedupCandidate {
  businessName: string;
  category: string;
  location: string;
  address?: string | null;
  city?: string | null;
  facebookUrl?: string | null;
  facebookPageId?: string | null;
  hasActiveFacebook?: boolean;
  websiteUrl?: string | null;
  normalizedDomain?: string | null;
  normalizedPhone?: string | null;
  firstDiscoveredByJobId?: string | null;
  source?: DedupSourceCandidate | null;
}

export interface DedupMatch {
  lead: Lead;
  matchedBy: DedupMatchReason;
}

export interface DedupResult {
  lead: Lead;
  isNew: boolean;
  matchedBy: DedupMatchReason | null;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002'
  );
}

function normalizeDomain(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') {
    return null;
  }

  let host = value.trim().toLowerCase();
  if (host.length === 0) {
    return null;
  }

  try {
    const url = new URL(host.includes('://') ? host : `https://${host}`);
    host = url.hostname;
  } catch {
    host = host.split('/')[0].split('?')[0].split('#')[0];
  }

  const normalized = host.replace(/^www\./, '').replace(/\.$/, '');
  return normalized.length > 0 ? normalized : null;
}

function normalizeFacebookUrl(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves duplicate leads using an ordered matching cascade:
 *
 * 1. Google Place ID (`LeadSource.externalId` with provider `GOOGLE_PLACES`)
 * 2. Canonical Facebook URL
 * 3. Canonical normalized domain
 * 4. E.164 normalized phone
 * 5. Fuzzy business name + city (similarity >= 0.88)
 *
 * Creation races that violate a unique constraint (`P2002`) are resolved by
 * re-running the cascade and returning the winning lead instead of throwing.
 */
export class DedupService {
  constructor(private readonly client: PrismaClient = defaultPrisma) {}

  async findExistingLead(candidate: DedupCandidate): Promise<DedupMatch | null> {
    const byPlaceId = await this.findByGooglePlaceId(candidate);
    if (byPlaceId) {
      return byPlaceId;
    }

    const byFacebook = await this.findByFacebookUrl(candidate);
    if (byFacebook) {
      return byFacebook;
    }

    const byDomain = await this.findByDomain(candidate);
    if (byDomain) {
      return byDomain;
    }

    const byPhone = await this.findByPhone(candidate);
    if (byPhone) {
      return byPhone;
    }

    return this.findByFuzzyNameAndCity(candidate);
  }

  async findOrCreateLead(candidate: DedupCandidate): Promise<DedupResult> {
    const existing = await this.findExistingLead(candidate);

    if (existing) {
      return { lead: existing.lead, isNew: false, matchedBy: existing.matchedBy };
    }

    return this.createLead(candidate);
  }

  async createLead(candidate: DedupCandidate): Promise<DedupResult> {
    try {
      const lead = await this.client.lead.create({
        data: this.buildCreateData(candidate),
      });

      return { lead, isNew: true, matchedBy: null };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const existing = await this.findExistingLead(candidate);

        if (existing) {
          return {
            lead: existing.lead,
            isNew: false,
            matchedBy: 'RACE_CONDITION',
          };
        }
      }

      throw error;
    }
  }

  private async findByGooglePlaceId(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const externalId = candidate.source?.externalId?.trim();
    const provider = candidate.source?.provider?.trim();

    if (!externalId || provider !== 'GOOGLE_PLACES') {
      return null;
    }

    const source = await this.client.leadSource.findFirst({
      where: { provider, externalId },
      include: { lead: true },
    });

    return source ? { lead: source.lead, matchedBy: 'GOOGLE_PLACE_ID' } : null;
  }

  private async findByFacebookUrl(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const facebookUrl = normalizeFacebookUrl(candidate.facebookUrl);

    if (!facebookUrl) {
      return null;
    }

    const lead = await this.client.lead.findUnique({
      where: { facebookUrl },
    });

    return lead ? { lead, matchedBy: 'FACEBOOK_URL' } : null;
  }

  private async findByDomain(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const normalizedDomain = normalizeDomain(
      candidate.normalizedDomain ?? candidate.websiteUrl
    );

    if (!normalizedDomain) {
      return null;
    }

    const lead = await this.client.lead.findUnique({
      where: { normalizedDomain },
    });

    return lead ? { lead, matchedBy: 'DOMAIN' } : null;
  }

  private async findByPhone(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const normalizedPhone = normalizeBdPhone(candidate.normalizedPhone);

    if (!normalizedPhone) {
      return null;
    }

    const lead = await this.client.lead.findUnique({
      where: { normalizedPhone },
    });

    return lead ? { lead, matchedBy: 'PHONE' } : null;
  }

  private async findByFuzzyNameAndCity(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const city = candidate.city?.trim();
    const businessName = candidate.businessName?.trim();

    if (!city || !businessName) {
      return null;
    }

    const candidates = await this.client.lead.findMany({
      where: { city: { equals: city, mode: 'insensitive' } },
      take: 50,
    });

    let best: { lead: Lead; similarity: number } | null = null;

    for (const lead of candidates) {
      const similarity = calculateStringSimilarity(
        businessName,
        lead.businessName
      );

      if (similarity >= FUZZY_MATCH_THRESHOLD && (!best || similarity > best.similarity)) {
        best = { lead, similarity };
      }
    }

    return best ? { lead: best.lead, matchedBy: 'FUZZY_NAME_CITY' } : null;
  }

  private buildCreateData(candidate: DedupCandidate): Prisma.LeadCreateInput {
    return {
      businessName: candidate.businessName.trim(),
      normalizedName: normalizeBusinessName(candidate.businessName),
      category: candidate.category.trim(),
      location: candidate.location.trim(),
      address: candidate.address ?? null,
      city: candidate.city ?? null,
      facebookUrl: normalizeFacebookUrl(candidate.facebookUrl),
      facebookPageId: candidate.facebookPageId ?? null,
      hasActiveFacebook:
        candidate.hasActiveFacebook ?? Boolean(candidate.facebookUrl),
      websiteUrl: candidate.websiteUrl ?? null,
      normalizedDomain: normalizeDomain(
        candidate.normalizedDomain ?? candidate.websiteUrl
      ),
      normalizedPhone: normalizeBdPhone(candidate.normalizedPhone),
      firstDiscoveredByJobId: candidate.firstDiscoveredByJobId ?? null,
    };
  }
}
