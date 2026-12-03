import { describe, expect, it, vi } from 'vitest';
import {
  BRAVE_SEARCH_WEB_ENDPOINT,
  BraveSearchError,
  BraveSearchProvider,
  buildBraveSearchRequest,
  clampBraveSearchCount,
  cleanBraveText,
  extractCandidateLinks,
  isFacebookDomain,
  parseBraveSearchResponse,
} from '../src/providers/search/brave-search.provider.js';

function createResponse(payload: unknown, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function asFetch(fn: ReturnType<typeof vi.fn>): typeof fetch {
  return fn as unknown as typeof fetch;
}

describe('Brave search request building', () => {
  it('builds a web search request with the subscription token header', () => {
    const request = buildBraveSearchRequest(
      { query: 'site:facebook.com "Clothing" "Dhaka"', count: 50 },
      { apiKey: 'brave-key' }
    );

    const url = new URL(request.url);
    expect(`${url.origin}${url.pathname}`).toBe(BRAVE_SEARCH_WEB_ENDPOINT);
    expect(url.searchParams.get('q')).toBe(
      'site:facebook.com "Clothing" "Dhaka"'
    );
    expect(url.searchParams.get('count')).toBe('20');
    expect(url.searchParams.get('country')).toBe('bd');
    expect(url.searchParams.get('search_lang')).toBe('en');

    expect(request.headers['X-Subscription-Token']).toBe('brave-key');
    expect(request.headers.Accept).toBe('application/json');
  });

  it('respects explicit count, country, and language overrides', () => {
    const request = buildBraveSearchRequest(
      { query: 'boutique', count: 5, country: 'US', language: 'BN' },
      { apiKey: 'brave-key' }
    );

    const url = new URL(request.url);
    expect(url.searchParams.get('count')).toBe('5');
    expect(url.searchParams.get('country')).toBe('us');
    expect(url.searchParams.get('search_lang')).toBe('bn');
  });

  it('clamps count between 1 and 20', () => {
    expect(clampBraveSearchCount(undefined)).toBe(20);
    expect(clampBraveSearchCount(7)).toBe(7);
    expect(clampBraveSearchCount(999)).toBe(20);
    expect(clampBraveSearchCount(0)).toBe(1);
  });

  it('throws when the query is empty', () => {
    expect(() =>
      buildBraveSearchRequest({ query: '   ' }, { apiKey: 'brave-key' })
    ).toThrow(/query is required/i);
  });
});

describe('Brave response parsing', () => {
  it('maps results and extracts Facebook and website candidates from snippets', () => {
    const results = parseBraveSearchResponse({
      web: {
        results: [
          {
            title: 'Rongdhonu <strong>Boutique</strong> | Dhaka',
            url: 'https://www.facebook.com/rongdhonuboutique',
            description:
              'Visit our page facebook.com/rongdhonuboutique or our store at rongdhonuboutique.com &amp; follow us.',
          },
          {
            title: 'Pioneer Footwear',
            url: 'https://pioneerfootwear.com.bd/about?ref=brave',
            description: 'Shoes in Chattogram. Contact hello@pioneer.com.',
          },
          {
            title: 'No URL item',
            description: 'missing url',
          },
        ],
      },
    });

    expect(results).toHaveLength(2);

    const [facebook, website] = results;
    expect(facebook.title).toBe('Rongdhonu Boutique | Dhaka');
    expect(facebook.url).toBe('https://www.facebook.com/rongdhonuboutique');
    expect(facebook.domain).toBe('facebook.com');
    expect(facebook.isFacebook).toBe(true);
    expect(facebook.snippet).toContain('rongdhonuboutique.com & follow us');
    expect(facebook.candidates?.map(candidate => candidate.domain)).toEqual(
      expect.arrayContaining(['facebook.com', 'rongdhonuboutique.com'])
    );

    expect(website.domain).toBe('pioneerfootwear.com.bd');
    expect(website.isFacebook).toBe(false);
    expect(website.description).toBe(
      'Shoes in Chattogram. Contact hello@pioneer.com.'
    );
    expect(
      website.candidates?.some(candidate => candidate.domain.includes('@'))
    ).toBe(false);
  });

  it('extracts candidates from bare domains and full URLs', () => {
    const candidates = extractCandidateLinks(
      'See https://aarong.com.bd, visit fb.com/aarong and instagram.com/aarong. Avoid foo@bar.com.'
    );

    expect(candidates.map(candidate => candidate.domain)).toEqual([
      'aarong.com.bd',
      'fb.com',
      'instagram.com',
    ]);
    expect(candidates[1].isFacebook).toBe(true);
  });

  it('identifies Facebook host variants', () => {
    expect(isFacebookDomain('facebook.com')).toBe(true);
    expect(isFacebookDomain('m.facebook.com')).toBe(true);
    expect(isFacebookDomain('www.fb.com')).toBe(true);
    expect(isFacebookDomain('notfacebook.com')).toBe(false);
  });

  it('cleans HTML markup and entities from text', () => {
    expect(
      cleanBraveText('<strong>Dhaka</strong>&#39;s &amp; best&nbsp;boutique')
    ).toBe("Dhaka's & best boutique");
  });
});

describe('BraveSearchProvider', () => {
  it('throws when the API key is missing', () => {
    expect(() => new BraveSearchProvider({ apiKey: '   ' })).toThrow(
      /api key is required/i
    );
  });

  it('requests results and returns parsed items', async () => {
    const fetchImpl = vi.fn(async () =>
      createResponse({
        web: {
          results: [
            {
              title: 'Aarong',
              url: 'https://www.facebook.com/aarong',
              description: 'Visit aarong.com.bd for more.',
            },
          ],
        },
      })
    );

    const provider = new BraveSearchProvider({
      apiKey: 'brave-key',
      fetchImpl: asFetch(fetchImpl),
      minRequestIntervalMs: 0,
      sleep: async () => {},
    });

    const result = await provider.search({
      query: 'site:facebook.com "Clothing" "Dhaka"',
      count: 10,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new URL(String(url)).searchParams.get('q')).toBe(
      'site:facebook.com "Clothing" "Dhaka"'
    );
    expect(init.method).toBe('GET');

    expect(result.provider).toBe('BRAVE_SEARCH');
    expect(result.query).toBe('site:facebook.com "Clothing" "Dhaka"');
    expect(result.results).toHaveLength(1);
    expect(result.results[0].candidates?.map(item => item.domain)).toEqual(
      expect.arrayContaining(['facebook.com', 'aarong.com.bd'])
    );
  });

  it('retries rate-limited requests with backoff and then succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        createResponse({}, 429, { 'retry-after': '0' })
      )
      .mockResolvedValueOnce(createResponse({ web: { results: [] } }));

    const sleep = vi.fn(async () => {});
    const provider = new BraveSearchProvider({
      apiKey: 'brave-key',
      fetchImpl: asFetch(fetchImpl),
      minRequestIntervalMs: 0,
      sleep,
    });

    const result = await provider.search({ query: 'boutique' });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(0);
    expect(result.results).toEqual([]);
  });

  it('throws a BraveSearchError after exhausting retries on server errors', async () => {
    const fetchImpl = vi.fn(async () => createResponse({}, 503));
    const provider = new BraveSearchProvider({
      apiKey: 'brave-key',
      fetchImpl: asFetch(fetchImpl),
      maxRetries: 1,
      minRequestIntervalMs: 0,
      baseDelayMs: 0,
      sleep: async () => {},
    });

    await expect(provider.search({ query: 'boutique' })).rejects.toBeInstanceOf(
      BraveSearchError
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not retry non-retryable client errors', async () => {
    const fetchImpl = vi.fn(async () => createResponse({}, 401));
    const provider = new BraveSearchProvider({
      apiKey: 'brave-key',
      fetchImpl: asFetch(fetchImpl),
      minRequestIntervalMs: 0,
      sleep: async () => {},
    });

    await expect(provider.search({ query: 'boutique' })).rejects.toMatchObject({
      name: 'BraveSearchError',
      status: 401,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
