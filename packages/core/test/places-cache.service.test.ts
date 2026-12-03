import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import {
  GOOGLE_PLACES_PROVIDER,
  PLACES_REFRESH_TTL_DAYS,
  PLACES_REFRESH_TTL_MS,
  PlacesCacheService,
} from '../src/services/places-cache.service.js';

function createMockClient() {
  const leadSource = {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };

  return {
    client: { leadSource } as unknown as PrismaClient,
    leadSource,
  };
}

describe('PlacesCacheService', () => {
  it('creates a Google Places source with a 30-day refresh TTL', async () => {
    const { client, leadSource } = createMockClient();
    leadSource.findFirst.mockResolvedValue(null);
    leadSource.create.mockResolvedValue({ id: 'source-1' });

    const now = new Date('2026-01-01T00:00:00.000Z');
    await new PlacesCacheService(client).recordPlaceSource({
      leadId: 'lead-1',
      placeId: '  ChIJ123  ',
      fields: {
        displayName: 'Rongdhonu Boutique',
        formattedAddress: 'Dhanmondi, Dhaka',
        websiteUri: null,
        internationalPhoneNumber: '+8801712345678',
      },
      now,
    });

    expect(leadSource.create).toHaveBeenCalledTimes(1);

    const { data } = leadSource.create.mock.calls[0][0];
    expect(data.provider).toBe(GOOGLE_PLACES_PROVIDER);
    expect(data.externalId).toBe('ChIJ123');
    expect(data.collectedAt).toEqual(now);
    expect(data.refreshAfter).toEqual(new Date('2026-01-31T00:00:00.000Z'));
    expect(
      data.refreshAfter.getTime() - data.collectedAt.getTime()
    ).toBe(PLACES_REFRESH_TTL_MS);
    expect(data.sourceUrl).toContain('place_id:ChIJ123');
    expect(data.metadata).toMatchObject({
      googlePlaceId: 'ChIJ123',
      displayName: 'Rongdhonu Boutique',
      formattedAddress: 'Dhanmondi, Dhaka',
      ttlDays: PLACES_REFRESH_TTL_DAYS,
    });
  });

  it('refreshes the TTL instead of duplicating an existing source', async () => {
    const { client, leadSource } = createMockClient();
    leadSource.findFirst.mockResolvedValue({ id: 'source-existing' });
    leadSource.update.mockResolvedValue({ id: 'source-existing' });

    const now = new Date('2026-03-01T12:00:00.000Z');
    await new PlacesCacheService(client).recordPlaceSource({
      leadId: 'lead-1',
      placeId: 'ChIJ123',
      now,
    });

    expect(leadSource.create).not.toHaveBeenCalled();
    expect(leadSource.update).toHaveBeenCalledTimes(1);

    const { where, data } = leadSource.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'source-existing' });
    expect(data.externalId).toBe('ChIJ123');
    expect(data.collectedAt).toEqual(now);
    expect(data.refreshAfter).toEqual(new Date('2026-03-31T12:00:00.000Z'));
  });

  it('finds the retained Google Place source by lead and place id', async () => {
    const { client, leadSource } = createMockClient();
    leadSource.findFirst.mockResolvedValue({ id: 'source-1' });

    const result = await new PlacesCacheService(client).getPlaceSource(
      'lead-1',
      ' ChIJ123 '
    );

    expect(result).toEqual({ id: 'source-1' });
    expect(leadSource.findFirst).toHaveBeenCalledWith({
      where: {
        leadId: 'lead-1',
        provider: GOOGLE_PLACES_PROVIDER,
        externalId: 'ChIJ123',
      },
    });
  });

  it('marks a source as refreshed with a fresh 30-day TTL', async () => {
    const { client, leadSource } = createMockClient();
    leadSource.update.mockResolvedValue({ id: 'source-1' });

    const now = new Date('2026-05-10T00:00:00.000Z');
    await new PlacesCacheService(client).markPlaceSourceRefreshed(
      'source-1',
      now
    );

    const { where, data } = leadSource.update.mock.calls[0][0];
    expect(where).toEqual({ id: 'source-1' });
    expect(data.collectedAt).toEqual(now);
    expect(data.refreshAfter).toEqual(new Date('2026-06-09T00:00:00.000Z'));
  });

  it('throws when a place id is missing', async () => {
    const { client } = createMockClient();

    await expect(
      new PlacesCacheService(client).recordPlaceSource({
        leadId: 'lead-1',
        placeId: '   ',
      })
    ).rejects.toThrow(/place id is required/i);
  });

  it('computes refresh due state from the stored TTL', () => {
    const now = new Date('2026-01-31T00:00:00.000Z');

    expect(PlacesCacheService.isRefreshDue(null, now)).toBe(true);
    expect(
      PlacesCacheService.isRefreshDue(new Date('2026-01-30T23:59:59Z'), now)
    ).toBe(true);
    expect(
      PlacesCacheService.isRefreshDue(new Date('2026-02-01T00:00:00Z'), now)
    ).toBe(false);
  });

  it('reports stale sources through the instance helper', () => {
    const { client } = createMockClient();
    const service = new PlacesCacheService(client);
    const now = new Date('2026-01-31T00:00:00.000Z');

    expect(
      service.isPlaceSourceStale({ refreshAfter: null }, now)
    ).toBe(true);
    expect(
      service.isPlaceSourceStale(
        { refreshAfter: new Date('2026-02-15T00:00:00Z') },
        now
      )
    ).toBe(false);
  });
});
