import type { Lead, PrismaClient } from '@dokanmela/db';
import { prisma as defaultPrisma, WebsiteStatus } from '@dokanmela/db';
import { OSM_ATTRIBUTION_TEXT } from '@dokanmela/shared';
import {
  GOOGLE_PLACES_PROVIDER_NAME,
  type GooglePlacesVerifyInput,
  type GooglePlacesVerifyResult,
} from '../providers/discovery/google-places.provider.js';
import type {
  DiscoveredBusiness,
  DiscoveryProvider,
} from '../providers/discovery/discovery.interface.js';
import { DiscoveryIngestionService } from './discovery-ingestion.service.js';
import { PlacesCacheService } from './places-cache.service.js';
import { ProviderQuota } from './provider-quota.service.js';

export interface PlacesVerifier {
  verify(
    input: GooglePlacesVerifyInput,
    options?: { skipQuotaCheck?: boolean }
  ): Promise<GooglePlacesVerifyResult>;
}

export interface DiscoveryOrchestratorOptions {
  client?: PrismaClient;
  quota?: ProviderQuota | null;
  placesCache?: PlacesCacheService;
  ingestion?: DiscoveryIngestionService;
  verifier?: PlacesVerifier | null;
}

export interface RunDiscoveryInput {
  searchJobId: string;
  createdById?: string | null;
  category: string;
  location: string;
  keywords?: string[];
  limit?: number;
  providers?: readonly DiscoveryProvider[];
  now?: Date;
  /** Persist `SearchJob.status = PARTIAL` when any provider was skipped. */
  updateJobStatus?: boolean;
}

export interface SkippedDiscoveryProvider {
  provider: string;
  reason: 'QUOTA_EXHAUSTED' | 'SKIPPED' | string;
}

export interface DiscoveryVerificationOutcome {
  leadId: string;
  placeId: string | null;
  hasWebsite: boolean;
  skipped: boolean;
}

export interface DiscoveryOrchestratorResult {
  searchJobId: string;
  provider: string;
  status: 'COMPLETED' | 'PARTIAL';
  partial: boolean;
  businesses: DiscoveredBusiness[];
  leads: Lead[];
  created: number;
  matched: number;
  processed: number;
  skippedProviders: SkippedDiscoveryProvider[];
  verifications: DiscoveryVerificationOutcome[];
  attribution: string | null;
}

function hasQuotaReason(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') {
    return false;
  }

  const record = metadata as Record<string, unknown>;
  return (
    record.skipped === true &&
    (record.skippedReason === 'QUOTA_EXHAUSTED' || record.quotaSkipped === true)
  );
}

/**
 * Coordinates all configured discovery sources for one search job.
 *
 * Raw provider results are used in-memory only: they flow through
 * `DiscoveryIngestionService`/`DedupService` and are never cached. When a
 * provider quota is exhausted the run continues with remaining providers,
 * marks the search job `PARTIAL`, and can be retried after the daily reset
 * because deduplication makes re-ingestion idempotent.
 */
export class DiscoveryOrchestrator {
  private readonly client: PrismaClient;
  private readonly quota: ProviderQuota | null;
  private readonly placesCache: PlacesCacheService;
  private readonly ingestion: DiscoveryIngestionService;
  private readonly verifier: PlacesVerifier | null;

  constructor(options: DiscoveryOrchestratorOptions = {}) {
    this.client = options.client ?? defaultPrisma;
    this.quota = options.quota ?? null;
    this.placesCache =
      options.placesCache ?? new PlacesCacheService(this.client);
    this.ingestion =
      options.ingestion ?? new DiscoveryIngestionService(this.client);
    this.verifier = options.verifier ?? null;
  }

  async run(input: RunDiscoveryInput): Promise<DiscoveryOrchestratorResult> {
    const now = input.now ?? new Date();
    const providers = (input.providers ?? []).filter(
      provider => provider.name !== GOOGLE_PLACES_PROVIDER_NAME
    );
    const skippedProviders: SkippedDiscoveryProvider[] = [];
    const allBusinesses: DiscoveredBusiness[] = [];
    const leadsById = new Map<string, Lead>();
    const providerNames: string[] = [];
    let created = 0;
    let matched = 0;
    let processed = 0;
    let attribution: string | null = null;

    for (const provider of providers) {
      providerNames.push(provider.name);

      if (this.quota) {
        if (provider.managesQuota) {
          // The provider consumes per outbound request; only check that the
          // daily quota is still usable so we avoid double counting.
          if (await this.quota.isExhausted(provider.name, now)) {
            skippedProviders.push({
              provider: provider.name,
              reason: 'QUOTA_EXHAUSTED',
            });
            continue;
          }
        } else {
          const quotaResult = await this.quota.consume(provider.name, now);
          if (!quotaResult.allowed) {
            skippedProviders.push({
              provider: provider.name,
              reason: 'QUOTA_EXHAUSTED',
            });
            continue;
          }
        }
      }

      const result = await provider.search({
        category: input.category,
        location: input.location,
        keywords: input.keywords,
        limit: input.limit,
      });

      if (hasQuotaReason(result.metadata)) {
        // A provider can hit its quota partway through a multi-area search.
        // Mark the run partial but still keep whatever was already fetched.
        skippedProviders.push({
          provider: provider.name,
          reason: 'QUOTA_EXHAUSTED',
        });
      }

      if (
        result.metadata &&
        typeof result.metadata === 'object' &&
        'attribution' in result.metadata
      ) {
        const value = (result.metadata as Record<string, unknown>).attribution;
        if (typeof value === 'string') {
          attribution = value;
        }
      }

      const byProvider = new Map<string, DiscoveredBusiness[]>();
      for (const business of result.businesses) {
        const providerName = business.provider?.trim() || result.provider;
        const group = byProvider.get(providerName) ?? [];
        group.push(business);
        byProvider.set(providerName, group);
      }

      for (const [providerName, businesses] of byProvider.entries()) {
        const summary = await this.ingestion.ingest({
          searchJobId: input.searchJobId,
          createdById: input.createdById ?? null,
          provider: providerName,
          businesses,
          now,
        });
        processed += summary.processed;
        created += summary.created;
        matched += summary.matched;
        for (const item of summary.results) {
          leadsById.set(item.lead.id, item.lead);
          allBusinesses.push(
            businesses.find(
              business =>
                business.businessName === item.lead.businessName ||
                (business.externalId &&
                  business.externalId === item.source?.externalId)
            ) ?? businesses[0]
          );
        }
      }
    }

    const verifications: DiscoveryVerificationOutcome[] = [];
    let placesPartial = false;

    if (this.verifier) {
      for (const lead of leadsById.values()) {
        if (this.quota) {
          const quotaResult = await this.quota.consume(
            GOOGLE_PLACES_PROVIDER_NAME,
            now
          );
          if (!quotaResult.allowed) {
            placesPartial = true;
            skippedProviders.push({
              provider: GOOGLE_PLACES_PROVIDER_NAME,
              reason: 'QUOTA_EXHAUSTED',
            });
            break;
          }
        }

        const verification = await this.verifier.verify(
          {
            businessName: lead.businessName,
            area: lead.location || lead.city || 'Bangladesh',
            location: lead.location,
          },
          { skipQuotaCheck: Boolean(this.quota) }
        );

        if (verification.skipped) {
          placesPartial = true;
          skippedProviders.push({
            provider: GOOGLE_PLACES_PROVIDER_NAME,
            reason: verification.skippedReason ?? 'QUOTA_EXHAUSTED',
          });
          break;
        }

        verifications.push({
          leadId: lead.id,
          placeId: verification.placeId,
          hasWebsite: verification.hasWebsite,
          skipped: false,
        });

        if (verification.placeId) {
          await this.placesCache.recordPlaceSource({
            leadId: lead.id,
            placeId: verification.placeId,
            fields: { websiteUri: verification.websiteUri },
            metadata: {
              verifyMode: true,
              hasWebsite: verification.hasWebsite,
            },
            now,
          });
        }

        if (verification.hasWebsite) {
          await this.client.lead.update({
            where: { id: lead.id },
            data: {
              websiteStatus: WebsiteStatus.HAS_WEBSITE,
              websiteCheckedAt: now,
            },
          });
        }
      }
    }

    const partial = skippedProviders.length > 0 || placesPartial;
    const status = partial ? 'PARTIAL' : 'COMPLETED';

    if (partial && input.updateJobStatus !== false) {
      const skippedNames = Array.from(
        new Set(skippedProviders.map(item => item.provider))
      ).join(', ');
      await this.client.searchJob.update({
        where: { id: input.searchJobId },
        data: {
          status: 'PARTIAL',
          errorMessage: `Provider quota exhausted; skipped ${skippedNames}. Resumable after daily quota reset.`,
        },
      });
    }

    const providerLabel =
      providerNames.join(',') || GOOGLE_PLACES_PROVIDER_NAME;

    return {
      searchJobId: input.searchJobId,
      provider: providerLabel,
      status,
      partial,
      businesses: allBusinesses,
      leads: Array.from(leadsById.values()),
      created,
      matched,
      processed,
      skippedProviders,
      verifications,
      attribution:
        attribution ??
        (allBusinesses.some(business => business.provider === 'OSM')
          ? OSM_ATTRIBUTION_TEXT
          : null),
    };
  }
}
