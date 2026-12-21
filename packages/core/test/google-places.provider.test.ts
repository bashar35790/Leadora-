import { describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_PLACES_FIELD_MASK,
  GOOGLE_PLACES_TEXT_SEARCH_URL,
  GooglePlacesError,
  GooglePlacesProvider,
  buildGooglePlacesRequest,
  buildGooglePlacesVerifyQuery,
} from '../src/providers/discovery/google-places.provider.js';
import type { ProviderQuota } from '../src/services/provider-quota.service.js';

function createFetchMock(payload: unknown, status = 200) {
  return vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { 'content-type': 'application/json' },
      })
  );
}

function asFetch(fn: ReturnType<typeof createFetchMock>): typeof fetch {
  return fn as unknown as typeof fetch;
}

describe('Google Places verify-mode request building', () => {
  it('builds the request payload with the strict verify-only field mask', () => {
    const request = buildGooglePlacesRequest(
      {
        businessName: 'Rongdhonu Boutique',
        area: 'Dhanmondi, Dhaka',
      },
      { apiKey: 'test-key' }
    );

    expect(request.url).toBe(GOOGLE_PLACES_TEXT_SEARCH_URL);
    expect(request.headers['X-Goog-Api-Key']).toBe('test-key');
    expect(request.headers['Content-Type']).toBe('application/json');
    expect(request.headers['X-Goog-FieldMask']).toBe(GOOGLE_PLACES_FIELD_MASK);
    expect(GOOGLE_PLACES_FIELD_MASK.split(',')).toEqual([
      'places.id',
      'places.websiteUri',
    ]);

    expect(request.body).toEqual({
      textQuery: 'Rongdhonu Boutique in Dhanmondi, Dhaka, Bangladesh',
      languageCode: 'en',
      regionCode: 'BD',
    });
  });

  it('does not duplicate Bangladesh when the area already includes it', () => {
    expect(
      buildGooglePlacesVerifyQuery({
        businessName: 'Pioneer Footwear',
        area: 'Agrabad, Chattogram, Bangladesh',
      })
    ).toBe('Pioneer Footwear in Agrabad, Chattogram, Bangladesh');
  });

  it('requires a business name and a small area', () => {
    expect(() =>
      buildGooglePlacesVerifyQuery({ businessName: '  ', area: 'Dhanmondi' })
    ).toThrow(/business name is required/i);
    expect(() =>
      buildGooglePlacesVerifyQuery({ businessName: 'Shop', area: '  ' })
    ).toThrow(/small area is required/i);
  });
});

describe('GooglePlacesProvider', () => {
  it('throws when the API key is missing', () => {
    expect(() => new GooglePlacesProvider({ apiKey: '   ' })).toThrow(
      /api key is required/i
    );
  });

  it('never performs broad category discovery through search()', async () => {
    const fetchImpl = createFetchMock({ places: [] });
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.businesses).toEqual([]);
    expect(result.metadata).toMatchObject({
      mode: 'VERIFY_ONLY',
      skipped: true,
      skippedReason: 'VERIFY_MODE_ONLY',
    });
  });

  it('verifies a business name and area and maps only the Place ID and website flag', async () => {
    const fetchImpl = createFetchMock({
      places: [
        {
          id: 'ChIJ-dhanmondi-boutique',
          websiteUri: 'https://rongdhonuboutique.com',
        },
      ],
    });

    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.verify({
      businessName: 'Rongdhonu Boutique',
      area: 'Dhanmondi, Dhaka',
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe(GOOGLE_PLACES_TEXT_SEARCH_URL);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['X-Goog-FieldMask']).toBe(
      GOOGLE_PLACES_FIELD_MASK
    );

    const body = JSON.parse(String(init?.body));
    expect(body.textQuery).toBe(
      'Rongdhonu Boutique in Dhanmondi, Dhaka, Bangladesh'
    );
    expect(body.regionCode).toBe('BD');

    expect(result).toMatchObject({
      provider: 'GOOGLE_PLACES',
      placeId: 'ChIJ-dhanmondi-boutique',
      hasWebsite: true,
      websiteUri: 'https://rongdhonuboutique.com',
      skipped: false,
      skippedReason: null,
    });
  });

  it('reports no independent website when websiteUri is absent', async () => {
    const fetchImpl = createFetchMock({
      places: [{ id: 'ChIJ-no-site' }],
    });
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.verify({
      businessName: 'Page Only Shop',
      area: 'Uttara',
    });

    expect(result.placeId).toBe('ChIJ-no-site');
    expect(result.hasWebsite).toBe(false);
    expect(result.websiteUri).toBeNull();
  });

  it('skips the request when the daily quota is exhausted', async () => {
    const fetchImpl = createFetchMock({ places: [] });
    const quota = {
      consume: vi.fn(async () => ({ allowed: false })),
    } as unknown as ProviderQuota;
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
      quota,
    });

    const result = await provider.verify({
      businessName: 'Rongdhonu Boutique',
      area: 'Dhanmondi',
    });

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(quota.consume).toHaveBeenCalledWith('GOOGLE_PLACES');
    expect(result).toMatchObject({
      placeId: null,
      hasWebsite: false,
      skipped: true,
      skippedReason: 'QUOTA_EXHAUSTED',
    });
  });

  it('does not double-consume quota when the caller already checked it', async () => {
    const fetchImpl = createFetchMock({
      places: [{ id: 'ChIJ-dhanmondi-boutique' }],
    });
    const quota = {
      consume: vi.fn(async () => ({ allowed: true })),
    } as unknown as ProviderQuota;
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
      quota,
    });

    await provider.verify(
      { businessName: 'Rongdhonu Boutique', area: 'Dhanmondi' },
      { skipQuotaCheck: true }
    );

    expect(quota.consume).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects with GooglePlacesError when the API responds with an error status', async () => {
    const fetchImpl = createFetchMock({ error: { message: 'quota' } }, 429);
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    await expect(
      provider.verify({ businessName: 'Shop', area: 'Dhanmondi' })
    ).rejects.toBeInstanceOf(GooglePlacesError);
  });

  it('rejects when the response embeds an error object', async () => {
    const fetchImpl = createFetchMock({
      error: { code: 400, message: 'Invalid field mask', status: 'INVALID' },
    });
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    await expect(
      provider.verify({ businessName: 'Shop', area: 'Dhanmondi' })
    ).rejects.toThrow(/invalid field mask/i);
  });

  it('returns an empty verification when no places are found', async () => {
    const fetchImpl = createFetchMock({ places: [] });
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.verify({
      businessName: 'Unknown Shop',
      area: 'Zindabazar, Sylhet',
    });

    expect(result.placeId).toBeNull();
    expect(result.hasWebsite).toBe(false);
    expect(result.skipped).toBe(false);
  });
});
