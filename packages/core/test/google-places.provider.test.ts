import { describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_PLACES_FIELD_MASK,
  GOOGLE_PLACES_TEXT_SEARCH_URL,
  GooglePlacesError,
  GooglePlacesProvider,
  buildGooglePlacesRequest,
  buildGooglePlacesTextQuery,
  clampGooglePlacesPageSize,
} from '../src/providers/discovery/google-places.provider.js';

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

describe('Google Places text search request building', () => {
  it('builds the request payload with the strict field mask', () => {
    const request = buildGooglePlacesRequest(
      {
        category: 'Clothing',
        location: 'Dhaka',
        keywords: ['panjabi'],
        limit: 50,
      },
      { apiKey: 'test-key' }
    );

    expect(request.url).toBe(GOOGLE_PLACES_TEXT_SEARCH_URL);
    expect(request.headers['X-Goog-Api-Key']).toBe('test-key');
    expect(request.headers['Content-Type']).toBe('application/json');
    expect(request.headers['X-Goog-FieldMask']).toBe(GOOGLE_PLACES_FIELD_MASK);
    expect(request.headers['X-Goog-FieldMask'].split(',')).toEqual([
      'places.id',
      'places.displayName',
      'places.formattedAddress',
      'places.websiteUri',
      'places.internationalPhoneNumber',
    ]);

    expect(request.body).toEqual({
      textQuery: 'Clothing panjabi in Dhaka, Bangladesh',
      languageCode: 'en',
      regionCode: 'BD',
      pageSize: 20,
    });
  });

  it('does not duplicate Bangladesh when the location already includes it', () => {
    expect(
      buildGooglePlacesTextQuery({
        category: 'Shoes',
        location: 'Chattogram, Bangladesh',
      })
    ).toBe('Shoes in Chattogram, Bangladesh');
  });

  it('clamps page size between 1 and 20', () => {
    expect(clampGooglePlacesPageSize(undefined)).toBe(20);
    expect(clampGooglePlacesPageSize(5)).toBe(5);
    expect(clampGooglePlacesPageSize(999)).toBe(20);
    expect(clampGooglePlacesPageSize(0)).toBe(1);
  });
});

describe('GooglePlacesProvider', () => {
  it('throws when the API key is missing', () => {
    expect(() => new GooglePlacesProvider({ apiKey: '   ' })).toThrow(
      /api key is required/i
    );
  });

  it('posts to the text search endpoint and maps the response', async () => {
    const fetchImpl = createFetchMock({
      places: [
        {
          id: 'ChIJ-dhanmondi-boutique',
          displayName: { text: 'Rongdhonu Boutique', languageCode: 'en' },
          formattedAddress: 'House 27, Road 11, Dhanmondi, Dhaka 1209',
          websiteUri: 'https://rongdhonuboutique.com',
          internationalPhoneNumber: '+8801712345678',
        },
        {
          id: 'ChIJ-agrabad-shoes',
          displayName: { text: 'Pioneer Footwear', languageCode: 'en' },
          formattedAddress: 'Agrabad Access Road, Chattogram 4100',
          internationalPhoneNumber: '+8801512345697',
        },
      ],
    });

    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
      limit: 10,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(String(url)).toBe(GOOGLE_PLACES_TEXT_SEARCH_URL);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['X-Goog-FieldMask']).toBe(
      GOOGLE_PLACES_FIELD_MASK
    );

    const body = JSON.parse(String(init?.body));
    expect(body.textQuery).toBe('Clothing in Dhaka, Bangladesh');
    expect(body.regionCode).toBe('BD');
    expect(body.pageSize).toBe(10);

    expect(result.provider).toBe('GOOGLE_PLACES');
    expect(result.businesses).toHaveLength(2);

    const [first, second] = result.businesses;
    expect(first).toMatchObject({
      externalId: 'ChIJ-dhanmondi-boutique',
      businessName: 'Rongdhonu Boutique',
      category: 'Clothing',
      city: 'Dhaka',
      websiteUrl: 'https://rongdhonuboutique.com',
      phone: '+8801712345678',
      facebookUrl: null,
    });
    expect(first.sourceUrl).toContain('place_id:ChIJ-dhanmondi-boutique');

    expect(second.city).toBe('Chattogram');
    expect(second.websiteUrl).toBeNull();
    expect(second.phone).toBe('+8801512345697');
  });

  it('rejects with GooglePlacesError when the API responds with an error status', async () => {
    const fetchImpl = createFetchMock({ error: { message: 'quota' } }, 429);
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    await expect(
      provider.search({ category: 'Clothing', location: 'Dhaka' })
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
      provider.search({ category: 'Clothing', location: 'Dhaka' })
    ).rejects.toThrow(/invalid field mask/i);
  });

  it('returns an empty business list when no places are found', async () => {
    const fetchImpl = createFetchMock({ places: [] });
    const provider = new GooglePlacesProvider({
      apiKey: 'test-key',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.search({
      category: 'Shoes',
      location: 'Sylhet',
    });

    expect(result.businesses).toEqual([]);
  });
});
