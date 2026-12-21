import type {
  Lead,
  LeadSource,
  Prisma,
  PrismaClient,
  SearchJobLead,
} from '@dokanmela/db';
import { prisma as defaultPrisma } from '@dokanmela/db';
import { OSM_ATTRIBUTION_TEXT } from '@dokanmela/shared';
import type { DiscoveredBusiness } from '../providers/discovery/discovery.interface.js';
import {
  DedupService,
  type DedupCandidate,
  type DedupMatchReason,
} from './dedup.service.js';
import {
  GOOGLE_PLACES_PROVIDER,
  PlacesCacheService,
} from './places-cache.service.js';

export interface DiscoveryIngestionInput {
  searchJobId: string;
  createdById?: string | null;
  provider: string;
  businesses: readonly DiscoveredBusiness[];
  /** Explicit TTL override for providers that retain derived fields. */
  refreshAfter?: Date | null;
  /** Collection timestamp used for sources and relations. */
  now?: Date;
}

export interface IngestedDiscoveryLead {
  lead: Lead;
  searchJobLead: SearchJobLead;
  source: LeadSource | null;
  /** True when this ingestion run created the underlying Lead record. */
  isNewLead: boolean;
  matchedBy: DedupMatchReason | null;
}

export interface DiscoveryIngestionSummary {
  searchJobId: string;
  provider: string;
  processed: number;
  created: number;
  matched: number;
  skipped: number;
  results: IngestedDiscoveryLead[];
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002'
  );
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Coordinates a discovery run's results with the deduplication cascade.
 *
 * For every discovered business it resolves or creates the underlying Lead,
 * records the provider footprint as a LeadSource, and links the lead to the
 * originating SearchJob through a SearchJobLead row. The `isNew` flag marks
 * whether this search job is the one that first discovered the lead.
 */
export class DiscoveryIngestionService {
  private readonly client: PrismaClient;
  private readonly dedup: DedupService;

  constructor(
    client: PrismaClient = defaultPrisma,
    dedup: DedupService = new DedupService(client)
  ) {
    this.client = client;
    this.dedup = dedup;
  }

  async ingest(
    input: DiscoveryIngestionInput
  ): Promise<DiscoveryIngestionSummary> {
    const searchJobId = clean(input.searchJobId);
    const createdById = clean(input.createdById);
    const provider = clean(input.provider);

    if (!searchJobId) {
      throw new Error('A search job ID is required to ingest discovered leads');
    }

    if (!provider) {
      throw new Error('A discovery provider name is required to ingest leads');
    }

    const now = input.now ?? new Date();
    const businesses = input.businesses ?? [];
    const results: IngestedDiscoveryLead[] = [];

    for (const business of businesses) {
      results.push(
        await this.ingestBusiness(
          searchJobId,
          createdById,
          provider,
          business,
          now,
          input.refreshAfter
        )
      );
    }

    const created = results.filter(result => result.isNewLead).length;

    return {
      searchJobId,
      provider,
      processed: results.length,
      created,
      matched: results.length - created,
      skipped: Math.max(businesses.length - results.length, 0),
      results,
    };
  }

  private async ingestBusiness(
    searchJobId: string,
    createdById: string | null,
    provider: string,
    business: DiscoveredBusiness,
    now: Date,
    refreshAfter: Date | null | undefined
  ): Promise<IngestedDiscoveryLead> {
    const candidate = this.toDedupCandidate(
      searchJobId,
      createdById,
      provider,
      business,
      refreshAfter
    );

    const resolved = await this.dedup.findOrCreateLead(candidate);

    const source = await this.recordSource(
      resolved.lead.id,
      provider,
      business,
      now,
      refreshAfter
    );

    const searchJobLead = await this.upsertSearchJobLead(
      searchJobId,
      resolved.lead.id,
      resolved.isNew,
      now
    );

    return {
      lead: resolved.lead,
      searchJobLead,
      source,
      isNewLead: resolved.isNew,
      matchedBy: resolved.matchedBy,
    };
  }

  private toDedupCandidate(
    searchJobId: string,
    createdById: string | null,
    provider: string,
    business: DiscoveredBusiness,
    refreshAfter: Date | null | undefined
  ): DedupCandidate {
    return {
      businessName: clean(business.businessName) ?? 'Unknown business',
      category: clean(business.category) ?? 'Uncategorized',
      location:
        clean(business.location) ?? clean(business.address) ?? 'Bangladesh',
      address: clean(business.address),
      city: clean(business.city),
      latitude:
        typeof business.latitude === 'number' &&
        Number.isFinite(business.latitude)
          ? business.latitude
          : null,
      longitude:
        typeof business.longitude === 'number' &&
        Number.isFinite(business.longitude)
          ? business.longitude
          : null,
      osmId: clean(business.osmId),
      googlePlaceId: clean(business.googlePlaceId),
      facebookUrl: clean(business.facebookUrl),
      hasActiveFacebook: Boolean(clean(business.facebookUrl)),
      websiteUrl: clean(business.websiteUrl),
      normalizedDomain: clean(business.websiteUrl),
      normalizedPhone: clean(business.phone),
      createdById,
      firstDiscoveredByJobId: searchJobId,
      source: {
        provider,
        externalId: clean(business.externalId),
        sourceUrl: clean(business.sourceUrl),
        metadata: business.metadata ?? null,
        refreshAfter: refreshAfter ?? null,
      },
    };
  }

  private async recordSource(
    leadId: string,
    provider: string,
    business: DiscoveredBusiness,
    now: Date,
    refreshAfter: Date | null | undefined
  ): Promise<LeadSource | null> {
    const externalId = clean(business.externalId);
    const sourceUrl = clean(business.sourceUrl);

    if (!externalId && !sourceUrl) {
      return null;
    }

    const effectiveRefreshAfter =
      refreshAfter !== undefined
        ? refreshAfter
        : provider === GOOGLE_PLACES_PROVIDER
          ? PlacesCacheService.computeRefreshAfter(now)
          : null;

    const metadata = this.buildSourceMetadata(provider, business, externalId);

    const existing = await this.findSource(
      leadId,
      provider,
      externalId,
      sourceUrl
    );

    if (existing) {
      return this.client.leadSource.update({
        where: { id: existing.id },
        data: {
          sourceUrl,
          metadata,
          collectedAt: now,
          refreshAfter: effectiveRefreshAfter,
        },
      });
    }

    try {
      return await this.client.leadSource.create({
        data: {
          leadId,
          provider,
          externalId,
          sourceUrl,
          metadata,
          collectedAt: now,
          refreshAfter: effectiveRefreshAfter,
        },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const raced = await this.findSource(
          leadId,
          provider,
          externalId,
          sourceUrl
        );

        if (raced) {
          return raced;
        }
      }

      throw error;
    }
  }

  private findSource(
    leadId: string,
    provider: string,
    externalId: string | null,
    sourceUrl: string | null
  ): Promise<LeadSource | null> {
    const where: Prisma.LeadSourceWhereInput = { leadId, provider };

    if (externalId) {
      where.externalId = externalId;
    } else if (sourceUrl) {
      where.sourceUrl = sourceUrl;
    }

    return this.client.leadSource.findFirst({ where });
  }

  private buildSourceMetadata(
    provider: string,
    business: DiscoveredBusiness,
    externalId: string | null
  ): Prisma.InputJsonObject {
    const extra = (business.metadata ?? {}) as Prisma.InputJsonObject;

    return {
      provider,
      externalId,
      businessName: clean(business.businessName),
      category: clean(business.category),
      location: clean(business.location),
      city: clean(business.city),
      osmId: clean(business.osmId),
      latitude:
        typeof business.latitude === 'number' &&
        Number.isFinite(business.latitude)
          ? business.latitude
          : null,
      longitude:
        typeof business.longitude === 'number' &&
        Number.isFinite(business.longitude)
          ? business.longitude
          : null,
      hasWebsiteCandidate: Boolean(clean(business.websiteUrl)),
      hasFacebookPresence: Boolean(clean(business.facebookUrl)),
      ...(provider === 'OSM'
        ? {
            attribution: OSM_ATTRIBUTION_TEXT,
            attributionUrl: 'https://www.openstreetmap.org/copyright',
          }
        : {}),
      ...extra,
    };
  }

  private async upsertSearchJobLead(
    searchJobId: string,
    leadId: string,
    isNew: boolean,
    now: Date
  ): Promise<SearchJobLead> {
    try {
      return await this.client.searchJobLead.upsert({
        where: { searchJobId_leadId: { searchJobId, leadId } },
        update: {},
        create: {
          searchJobId,
          leadId,
          isNew,
          discoveredAt: now,
        },
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const existing = await this.client.searchJobLead.findUnique({
          where: { searchJobId_leadId: { searchJobId, leadId } },
        });

        if (existing) {
          return existing;
        }
      }

      throw error;
    }
  }
}
