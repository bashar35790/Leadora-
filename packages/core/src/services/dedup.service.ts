import type { Lead, Prisma, PrismaClient } from '@dokanmela/db';
import { prisma as defaultPrisma } from '@dokanmela/db';
import {
  OSM_FUZZY_MATCH_DISTANCE_METERS,
  OSM_FUZZY_MATCH_THRESHOLD,
  calculateStringSimilarity,
  normalizeBdPhone,
  normalizeBusinessName,
} from '@dokanmela/shared';

/** Minimum similarity for a fuzzy name + city duplicate match. */
export const FUZZY_MATCH_THRESHOLD = OSM_FUZZY_MATCH_THRESHOLD;

export { OSM_FUZZY_MATCH_DISTANCE_METERS };

export type DedupMatchReason =
  | 'GOOGLE_PLACE_ID'
  | 'OSM_ID'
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
  latitude?: number | null;
  longitude?: number | null;
  osmId?: string | null;
  googlePlaceId?: string | null;
  facebookUrl?: string | null;
  facebookPageId?: string | null;
  hasActiveFacebook?: boolean;
  websiteUrl?: string | null;
  normalizedDomain?: string | null;
  normalizedPhone?: string | null;
  createdById?: string | null;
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

const EARTH_RADIUS_METERS = 6_371_000;

/** Great-circle distance in meters between two WGS84 coordinates. */
export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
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

function cleanOsmId(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function cleanUserId(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed.length > 0 ? trimmed : null;
}

function hasCoordinates(value: {
  latitude?: number | null;
  longitude?: number | null;
}): value is { latitude: number; longitude: number } {
  return (
    typeof value.latitude === 'number' &&
    Number.isFinite(value.latitude) &&
    typeof value.longitude === 'number' &&
    Number.isFinite(value.longitude)
  );
}

/**
 * Resolves duplicate leads using an ordered matching cascade:
 *
 * 1. Google Place ID (`LeadSource.externalId` with provider `GOOGLE_PLACES`)
 * 2. OpenStreetMap ID (`Lead.osmId` / OSM source `externalId`)
 * 3. Canonical Facebook URL
 * 4. Canonical normalized domain
 * 5. E.164 normalized phone
 * 6. Fuzzy business name + same city, requiring Haversine distance <= 150 m
 *    when both records have coordinates (falls back to same-city name match
 *    when coordinates are missing).
 *
 * Creation races that violate a unique constraint (`P2002`) are resolved by
 * re-running the cascade and returning the winning lead instead of throwing.
 */
export class DedupService {
  constructor(private readonly client: PrismaClient = defaultPrisma) {}

  async findExistingLead(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const byPlaceId = await this.findByGooglePlaceId(candidate);
    if (byPlaceId) {
      return byPlaceId;
    }

    const byOsmId = await this.findByOsmId(candidate);
    if (byOsmId) {
      return byOsmId;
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
      return {
        lead: existing.lead,
        isNew: false,
        matchedBy: existing.matchedBy,
      };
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
    const provider = candidate.source?.provider?.trim();
    const externalId =
      candidate.googlePlaceId?.trim() ||
      (provider === 'GOOGLE_PLACES'
        ? candidate.source?.externalId?.trim()
        : undefined);

    if (!externalId) {
      return null;
    }

    const createdById = cleanUserId(candidate.createdById);
    const source = await this.client.leadSource.findFirst({
      where: {
        provider: 'GOOGLE_PLACES',
        externalId,
        lead: { createdById },
      },
      include: { lead: true },
    });

    return source ? { lead: source.lead, matchedBy: 'GOOGLE_PLACE_ID' } : null;
  }

  private async findByOsmId(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const osmId =
      cleanOsmId(candidate.osmId) ??
      (candidate.source?.provider === 'OSM'
        ? cleanOsmId(candidate.source.externalId)
        : null);

    if (!osmId) {
      return null;
    }

    const createdById = cleanUserId(candidate.createdById);
    const lead = createdById
      ? await this.client.lead.findUnique({
          where: { createdById_osmId: { createdById, osmId } },
        })
      : await this.client.lead.findFirst({
          where: { createdById: null, osmId },
        });

    return lead ? { lead, matchedBy: 'OSM_ID' } : null;
  }

  private async findByFacebookUrl(
    candidate: DedupCandidate
  ): Promise<DedupMatch | null> {
    const facebookUrl = normalizeFacebookUrl(candidate.facebookUrl);

    if (!facebookUrl) {
      return null;
    }

    const createdById = cleanUserId(candidate.createdById);
    const lead = createdById
      ? await this.client.lead.findUnique({
          where: { createdById_facebookUrl: { createdById, facebookUrl } },
        })
      : await this.client.lead.findFirst({
          where: { createdById: null, facebookUrl },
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

    const createdById = cleanUserId(candidate.createdById);
    const lead = createdById
      ? await this.client.lead.findUnique({
          where: {
            createdById_normalizedDomain: { createdById, normalizedDomain },
          },
        })
      : await this.client.lead.findFirst({
          where: { createdById: null, normalizedDomain },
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

    const createdById = cleanUserId(candidate.createdById);
    const lead = createdById
      ? await this.client.lead.findUnique({
          where: {
            createdById_normalizedPhone: { createdById, normalizedPhone },
          },
        })
      : await this.client.lead.findFirst({
          where: { createdById: null, normalizedPhone },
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

    const createdById = cleanUserId(candidate.createdById);
    const candidates = await this.client.lead.findMany({
      where: { createdById, city: { equals: city, mode: 'insensitive' } },
      take: 50,
    });

    let best: { lead: Lead; similarity: number } | null = null;
    const candidateHasCoordinates = hasCoordinates(
      candidate as {
        latitude?: number | null;
        longitude?: number | null;
      }
    );

    for (const lead of candidates) {
      if (lead.city && lead.city.toLowerCase() !== city.toLowerCase()) {
        continue;
      }

      const similarity = calculateStringSimilarity(
        businessName,
        lead.businessName
      );

      if (similarity < FUZZY_MATCH_THRESHOLD) {
        continue;
      }

      if (candidateHasCoordinates && hasCoordinates(lead)) {
        const distance = haversineDistanceMeters(
          candidate.latitude as number,
          candidate.longitude as number,
          lead.latitude,
          lead.longitude
        );

        if (distance > OSM_FUZZY_MATCH_DISTANCE_METERS) {
          continue;
        }
      }

      if (!best || similarity > best.similarity) {
        best = { lead, similarity };
      }
    }

    return best ? { lead: best.lead, matchedBy: 'FUZZY_NAME_CITY' } : null;
  }

  private buildCreateData(
    candidate: DedupCandidate
  ): Prisma.LeadUncheckedCreateInput {
    return {
      businessName: candidate.businessName.trim(),
      normalizedName: normalizeBusinessName(candidate.businessName),
      category: candidate.category.trim(),
      location: candidate.location.trim(),
      address: candidate.address ?? null,
      city: candidate.city ?? null,
      latitude:
        typeof candidate.latitude === 'number' &&
        Number.isFinite(candidate.latitude)
          ? candidate.latitude
          : null,
      longitude:
        typeof candidate.longitude === 'number' &&
        Number.isFinite(candidate.longitude)
          ? candidate.longitude
          : null,
      osmId: cleanOsmId(candidate.osmId),
      facebookUrl: normalizeFacebookUrl(candidate.facebookUrl),
      facebookPageId: candidate.facebookPageId ?? null,
      hasActiveFacebook:
        candidate.hasActiveFacebook ?? Boolean(candidate.facebookUrl),
      websiteUrl: candidate.websiteUrl ?? null,
      normalizedDomain: normalizeDomain(
        candidate.normalizedDomain ?? candidate.websiteUrl
      ),
      normalizedPhone: normalizeBdPhone(candidate.normalizedPhone),
      createdById: cleanUserId(candidate.createdById),
      firstDiscoveredByJobId: candidate.firstDiscoveredByJobId ?? null,
    };
  }
}
