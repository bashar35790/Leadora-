import type { LeadSource, Prisma, PrismaClient } from '@dokanmela/db';
import { prisma as defaultPrisma } from '@dokanmela/db';

export const GOOGLE_PLACES_PROVIDER = 'GOOGLE_PLACES';

export const PLACES_REFRESH_TTL_DAYS = 30;

export const PLACES_REFRESH_TTL_MS =
  PLACES_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000;

export interface GooglePlacesDerivedFields {
  displayName?: string | null;
  formattedAddress?: string | null;
  websiteUri?: string | null;
  internationalPhoneNumber?: string | null;
}

export interface RecordPlaceSourceInput {
  leadId: string;
  placeId: string;
  sourceUrl?: string | null;
  fields?: GooglePlacesDerivedFields;
  metadata?: Record<string, unknown> | null;
  now?: Date;
}

function parseDate(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }

  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export class PlacesCacheService {
  constructor(private readonly client: PrismaClient = defaultPrisma) {}

  static computeRefreshAfter(from: Date = new Date()): Date {
    return new Date(from.getTime() + PLACES_REFRESH_TTL_MS);
  }

  static isRefreshDue(
    refreshAfter: Date | string | null | undefined,
    now: Date = new Date()
  ): boolean {
    const dueAt = parseDate(refreshAfter);

    if (!dueAt) {
      return true;
    }

    return dueAt.getTime() <= now.getTime();
  }

  static buildPlaceSourceUrl(placeId: string): string {
    return `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(
      placeId
    )}`;
  }

  isPlaceSourceStale(
    source: Pick<LeadSource, 'refreshAfter'>,
    now: Date = new Date()
  ): boolean {
    return PlacesCacheService.isRefreshDue(source.refreshAfter, now);
  }

  async getPlaceSource(
    leadId: string,
    placeId: string
  ): Promise<LeadSource | null> {
    const normalizedPlaceId = this.normalizePlaceId(placeId);

    return this.client.leadSource.findFirst({
      where: {
        leadId,
        provider: GOOGLE_PLACES_PROVIDER,
        externalId: normalizedPlaceId,
      },
    });
  }

  async recordPlaceSource(input: RecordPlaceSourceInput): Promise<LeadSource> {
    const placeId = this.normalizePlaceId(input.placeId);
    const collectedAt = input.now ?? new Date();
    const refreshAfter = PlacesCacheService.computeRefreshAfter(collectedAt);
    const sourceUrl =
      input.sourceUrl ?? PlacesCacheService.buildPlaceSourceUrl(placeId);
    const metadata = this.buildMetadata(placeId, input);

    const existing = await this.client.leadSource.findFirst({
      where: {
        leadId: input.leadId,
        provider: GOOGLE_PLACES_PROVIDER,
        externalId: placeId,
      },
    });

    if (existing) {
      return this.client.leadSource.update({
        where: { id: existing.id },
        data: {
          provider: GOOGLE_PLACES_PROVIDER,
          externalId: placeId,
          sourceUrl,
          metadata,
          collectedAt,
          refreshAfter,
        },
      });
    }

    return this.client.leadSource.create({
      data: {
        leadId: input.leadId,
        provider: GOOGLE_PLACES_PROVIDER,
        externalId: placeId,
        sourceUrl,
        metadata,
        collectedAt,
        refreshAfter,
      },
    });
  }

  async markPlaceSourceRefreshed(
    sourceId: string,
    now: Date = new Date()
  ): Promise<LeadSource> {
    return this.client.leadSource.update({
      where: { id: sourceId },
      data: {
        collectedAt: now,
        refreshAfter: PlacesCacheService.computeRefreshAfter(now),
      },
    });
  }

  /**
   * Purges non-ID Places fields once the cache TTL has elapsed while retaining
   * the permanent Google Place ID in `externalId`.
   */
  async purgeStalePlaceMetadata(
    source: Pick<LeadSource, 'id' | 'refreshAfter'>,
    now: Date = new Date()
  ): Promise<boolean> {
    if (!this.isPlaceSourceStale(source, now)) {
      return false;
    }

    await this.client.leadSource.update({
      where: { id: source.id },
      data: {
        metadata: {
          googlePlaceId: null,
          purgedAt: now.toISOString(),
        },
      },
    });
    return true;
  }

  private normalizePlaceId(placeId: string | null | undefined): string {
    const normalized = placeId?.trim();

    if (!normalized) {
      throw new Error('Google Place ID is required to record a place source');
    }

    return normalized;
  }

  private buildMetadata(
    placeId: string,
    input: RecordPlaceSourceInput
  ): Prisma.InputJsonObject {
    const fields = input.fields ?? {};
    const extra = (input.metadata ?? {}) as Prisma.InputJsonObject;

    return {
      googlePlaceId: placeId,
      displayName: fields.displayName ?? null,
      formattedAddress: fields.formattedAddress ?? null,
      websiteUri: fields.websiteUri ?? null,
      internationalPhoneNumber: fields.internationalPhoneNumber ?? null,
      ttlDays: PLACES_REFRESH_TTL_DAYS,
      shortLived: true,
      ...extra,
    };
  }
}
