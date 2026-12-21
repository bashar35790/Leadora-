import { describe, expect, it, vi } from 'vitest';
import { OSM_ATTRIBUTION_TEXT } from '@dokanmela/shared';
import type { ProviderQuota } from '../../services/provider-quota.service.js';
import {
  OsmOverpassProvider,
  buildOverpassAreaQuery,
  mapOverpassElementToBusiness,
  resolveOsmSearchAreas,
  resolveOsmShopTags,
} from './osm-overpass.provider.js';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function asFetch(fn: ReturnType<typeof vi.fn>): typeof fetch {
  return fn as unknown as typeof fetch;
}

function createQuota(allowed = true): ProviderQuota & {
  consume: ReturnType<typeof vi.fn>;
} {
  return {
    consume: vi.fn(async () => ({
      allowed,
      status: allowed ? 'OK' : 'EXHAUSTED',
    })),
  } as unknown as ProviderQuota & { consume: ReturnType<typeof vi.fn> };
}

describe('OpenStreetMap area scoping', () => {
  it('uses the named neighborhood from a location with a city', () => {
    expect(resolveOsmSearchAreas('Mirpur 1, Dhaka')).toEqual(['Mirpur 1']);
    expect(resolveOsmSearchAreas('Dhanmondi, Dhaka')).toEqual(['Dhanmondi']);
  });

  it('falls back to named small neighborhoods for known city-only queries', () => {
    const areas = resolveOsmSearchAreas('Dhaka');
    expect(areas.length).toBeGreaterThan(1);
    expect(areas).toContain('Dhanmondi');
    expect(areas).toContain('Mirpur 10');
    expect(areas).not.toContain('Dhaka');
  });

  it('refuses to create a city-wide query for unknown or large cities', () => {
    expect(resolveOsmSearchAreas('Barishal')).toEqual([]);
    expect(resolveOsmSearchAreas('Bangladesh')).toEqual([]);
    expect(resolveOsmSearchAreas('   ')).toEqual([]);
  });

  it('builds an Overpass query restricted to a named small area', () => {
    const query = buildOverpassAreaQuery(
      'Mirpur 1',
      resolveOsmShopTags({
        category: 'Clothing',
      })
    );

    expect(query).toContain('area["name"="Mirpur 1"]');
    expect(query).toContain('area.searchArea');
    expect(query).toContain('nwr["shop"~"^(clothes|boutique|fabric)$"]');
    expect(query).not.toMatch(/area\["name"=/i.test('') ? /$^/ : /Dhaka/);
  });

  it('escapes quotes in area names', () => {
    const query = buildOverpassAreaQuery('Area "1"', ['clothes']);
    expect(query).toContain('area["name"="Area \\"1\\""]');
  });
});

describe('OpenStreetMap tag mapping', () => {
  it('maps OSM tags to the discovered business shape', () => {
    const business = mapOverpassElementToBusiness(
      {
        type: 'node',
        id: 101,
        lat: 23.7465,
        lon: 90.3762,
        tags: {
          name: 'Rongdhonu Boutique',
          shop: 'clothes',
          phone: '+8801712345678',
          website: 'https://rongdhonu.example',
          'contact:facebook': 'rongdhonuboutique',
          'addr:street': 'Road 11',
          'addr:city': 'Dhaka',
          description: 'Handloom saree collection',
          opening_hours: '10:00-21:00',
          internal: 'should-not-be-copied',
        },
      },
      {
        category: 'Clothing',
        location: 'Dhanmondi, Dhaka',
        limit: 10,
      },
      'Dhanmondi'
    );

    expect(business).toMatchObject({
      provider: 'OSM',
      externalId: 'node/101',
      osmId: 'node/101',
      businessName: 'Rongdhonu Boutique',
      category: 'Clothing',
      city: 'Dhaka',
      latitude: 23.7465,
      longitude: 90.3762,
      phone: '+8801712345678',
      websiteUrl: 'https://rongdhonu.example',
      facebookUrl: 'https://facebook.com/rongdhonuboutique',
      sourceUrl: 'https://www.openstreetmap.org/node/101',
    });
    expect(business?.metadata).toMatchObject({
      provider: 'OSM',
      osmId: 'node/101',
      osmType: 'node',
      osmArea: 'Dhanmondi',
      attribution: OSM_ATTRIBUTION_TEXT,
      attributionUrl: 'https://www.openstreetmap.org/copyright',
      shop: 'clothes',
    });
    expect(JSON.stringify(business)).not.toContain('should-not-be-copied');
  });

  it('maps ways using center coordinates and contact-prefixed tags', () => {
    const business = mapOverpassElementToBusiness(
      {
        type: 'way',
        id: 202,
        center: { lat: 22.3569, lon: 91.7832 },
        tags: {
          name: 'Chattogram Shoes',
          'contact:phone': '+8801812345678',
          'contact:website': 'https://ctgshoes.example',
        },
      },
      { category: 'Shoes', location: 'Agrabad, Chattogram' },
      'Agrabad'
    );

    expect(business).toMatchObject({
      osmId: 'way/202',
      latitude: 22.3569,
      longitude: 91.7832,
      phone: '+8801812345678',
      websiteUrl: 'https://ctgshoes.example',
    });
    expect(business?.location).toContain('Chattogram');
  });

  it('drops untagged elements without names', () => {
    expect(
      mapOverpassElementToBusiness(
        { type: 'node', id: 303, tags: { shop: 'clothes' } },
        { category: 'Clothing', location: 'Dhanmondi, Dhaka' },
        'Dhanmondi'
      )
    ).toBeNull();
  });
});

describe('OsmOverpassProvider requests', () => {
  it('queries one small area at a time with delay and maps results', async () => {
    const sleeps: number[] = [];
    let active = 0;
    let maxActive = 0;
    const fetchImpl = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        // Ensure requests are never concurrent.
        await Promise.resolve();
        active -= 1;

        const body = String(init?.body ?? '');
        const area = body.includes('Dhanmondi') ? 'Dhanmondi' : 'Uttara';
        return jsonResponse({
          elements: [
            {
              type: 'node',
              id: area === 'Dhanmondi' ? 1 : 2,
              lat: 23.7,
              lon: 90.3,
              tags: {
                name: `${area} Boutique`,
                shop: 'clothes',
                phone: '+8801712345678',
              },
            },
          ],
        });
      }
    );

    let clock = 0;
    const provider = new OsmOverpassProvider({
      endpoint: 'https://overpass.test/api/interpreter',
      fetchImpl: asFetch(fetchImpl),
      quota: createQuota(true),
      minRequestIntervalMs: 1000,
      sleep: async ms => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
      timeoutMs: 1000,
    });

    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhanmondi, Dhaka',
      keywords: ['boutique'],
      limit: 10,
    });

    // Dhanmondi only: small segments are extracted from the location.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(maxActive).toBe(1);
    expect(sleeps).toEqual([]);
    expect(result.provider).toBe('OSM');
    expect(result.businesses).toHaveLength(1);
    expect(result.businesses[0]).toMatchObject({
      osmId: 'node/1',
      businessName: 'Dhanmondi Boutique',
    });
    expect(result.metadata).toMatchObject({
      attribution: OSM_ATTRIBUTION_TEXT,
      skipped: false,
      quotaSkipped: false,
    });
    expect(String(fetchImpl.mock.calls[0][1]?.body)).toContain(
      'area%5B%22name%22%3D%22Dhanmondi%22%5D'
    );
  });

  it('serializes multiple small-area requests and pauses between them', async () => {
    const sleeps: number[] = [];
    let active = 0;
    let maxActive = 0;
    const fetchImpl = vi.fn(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 0));
      active -= 1;
      return jsonResponse({ elements: [] });
    });

    let clock = 0;
    const provider = new OsmOverpassProvider({
      fetchImpl: asFetch(fetchImpl),
      quota: createQuota(true),
      minRequestIntervalMs: 1000,
      sleep: async ms => {
        sleeps.push(ms);
        clock += ms;
      },
      now: () => clock,
      timeoutMs: 1000,
    });

    await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
      keywords: ['boutique'],
      limit: 10,
    });

    // Uses the Dhaka small-area list, never a city-wide query.
    const dhakaAreas = resolveOsmSearchAreas('Dhaka');
    expect(fetchImpl).toHaveBeenCalledTimes(dhakaAreas.length);
    expect(maxActive).toBe(1);
    expect(sleeps.length).toBe(dhakaAreas.length - 1);
    expect(sleeps.every(ms => ms === 1000)).toBe(true);
  });

  it('retries transient failures with exponential backoff', async () => {
    const sleeps: number[] = [];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'busy' }, 503))
      .mockResolvedValueOnce(jsonResponse({ error: 'busy' }, 429))
      .mockResolvedValueOnce(
        jsonResponse({
          elements: [
            {
              type: 'node',
              id: 7,
              tags: { name: 'Recovered Shop', shop: 'gift' },
            },
          ],
        })
      );

    const provider = new OsmOverpassProvider({
      fetchImpl: asFetch(fetchImpl),
      quota: createQuota(true),
      maxRetries: 2,
      baseDelayMs: 100,
      maxDelayMs: 400,
      minRequestIntervalMs: 0,
      sleep: async ms => {
        sleeps.push(ms);
      },
      timeoutMs: 1000,
    });

    const result = await provider.search({
      category: 'Gifts',
      location: 'Dhanmondi, Dhaka',
      limit: 5,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([100, 200]);
    expect(result.businesses[0]?.businessName).toBe('Recovered Shop');
  });

  it('aborts and retries timed-out requests before failing', async () => {
    const sleeps: number[] = [];
    const fetchImpl = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        })
    );

    const provider = new OsmOverpassProvider({
      fetchImpl: asFetch(fetchImpl),
      quota: createQuota(true),
      maxRetries: 1,
      baseDelayMs: 10,
      minRequestIntervalMs: 0,
      timeoutMs: 5,
      sleep: async ms => {
        sleeps.push(ms);
      },
    });

    await expect(
      provider.search({
        category: 'Clothing',
        location: 'Dhanmondi, Dhaka',
        limit: 5,
      })
    ).rejects.toThrow(/Overpass request failed/i);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([10]);
  });

  it('skips gracefully when the provider quota is exhausted', async () => {
    const fetchImpl = vi.fn();
    const quota = createQuota(false);

    const provider = new OsmOverpassProvider({
      fetchImpl: asFetch(fetchImpl),
      quota,
      minRequestIntervalMs: 0,
    });

    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhanmondi, Dhaka',
      limit: 5,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(quota.consume).toHaveBeenCalledWith('OSM');
    expect(result.businesses).toEqual([]);
    expect(result.metadata).toMatchObject({
      skipped: true,
      skippedReason: 'QUOTA_EXHAUSTED',
      quotaSkipped: true,
    });
  });

  it('returns a skipped AREA_REQUIRED result for unsupported city-only queries', async () => {
    const fetchImpl = vi.fn();
    const provider = new OsmOverpassProvider({
      fetchImpl: asFetch(fetchImpl),
      minRequestIntervalMs: 0,
    });

    const result = await provider.search({
      category: 'Clothing',
      location: 'Barishal',
      limit: 5,
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.businesses).toEqual([]);
    expect(result.metadata).toMatchObject({
      skipped: true,
      skippedReason: 'AREA_REQUIRED',
    });
  });
});
