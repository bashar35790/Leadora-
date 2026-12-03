import { describe, expect, it, vi } from 'vitest';
import {
  META_GRAPH_DEFAULT_API_VERSION,
  META_GRAPH_DEFAULT_BASE_URL,
  META_GRAPH_PAGE_FIELDS,
  META_GRAPH_PROVIDER_NAME,
  MetaGraphProvider,
  buildMetaGraphPageRequest,
  metaGraphProviderFromEnv,
} from '../src/providers/facebook/meta-graph.provider.js';

function createResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function asFetch(fn: ReturnType<typeof vi.fn>): typeof fetch {
  return fn as unknown as typeof fetch;
}

describe('buildMetaGraphPageRequest', () => {
  it('targets the versioned graph node with public page fields', () => {
    const request = buildMetaGraphPageRequest(
      'https://www.facebook.com/AarongBD?ref=page_internal',
      { accessToken: 'test-token' }
    );

    const url = new URL(request.url);
    expect(`${url.origin}${url.pathname}`).toBe(
      `${META_GRAPH_DEFAULT_BASE_URL}/${META_GRAPH_DEFAULT_API_VERSION}/aarongbd`
    );
    expect(url.searchParams.get('fields')).toBe(
      META_GRAPH_PAGE_FIELDS.join(',')
    );
    expect(request.headers.Authorization).toBe('Bearer test-token');
    expect(request.headers.Accept).toBe('application/json');
  });

  it('accepts numeric IDs and legacy page URLs', () => {
    expect(
      new URL(
        buildMetaGraphPageRequest('123456789012345', {
          accessToken: 'token',
        }).url
      ).pathname
    ).toBe(`/${META_GRAPH_DEFAULT_API_VERSION}/123456789012345`);

    expect(
      new URL(
        buildMetaGraphPageRequest(
          'https://facebook.com/pages/Aarong/123456789012345',
          { accessToken: 'token' }
        ).url
      ).pathname
    ).toBe(`/${META_GRAPH_DEFAULT_API_VERSION}/123456789012345`);
  });

  it('honors custom API version and base URL', () => {
    const request = buildMetaGraphPageRequest('aarongbd', {
      accessToken: 'token',
      baseUrl: 'https://graph.example.com/',
      apiVersion: '/v19.0/',
    });

    expect(new URL(request.url).toString()).toContain(
      'https://graph.example.com/v19.0/aarongbd'
    );
  });

  it('throws when the token or page reference is missing', () => {
    expect(() =>
      buildMetaGraphPageRequest('aarongbd', { accessToken: '   ' })
    ).toThrow(/access token is required/i);

    expect(() =>
      buildMetaGraphPageRequest('   ', { accessToken: 'token' })
    ).toThrow(/page id or url is required/i);
  });
});

describe('MetaGraphProvider', () => {
  it('returns an unconfigured result without making a request when credentials are omitted', async () => {
    const fetchImpl = vi.fn();
    const provider = new MetaGraphProvider({
      accessToken: null,
      fetchImpl: asFetch(fetchImpl),
    });

    expect(provider.isConfigured()).toBe(false);

    const result = await provider.getPageInfo(
      'https://facebook.com/aarongbd'
    );

    expect(result).toMatchObject({
      provider: META_GRAPH_PROVIDER_NAME,
      status: 'UNCONFIGURED',
      configured: false,
      page: null,
      fetchedAt: null,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('treats a whitespace token as unconfigured', async () => {
    const provider = new MetaGraphProvider({ accessToken: '   ' });

    expect(provider.isConfigured()).toBe(false);
    expect((await provider.getPageInfo('aarongbd')).status).toBe(
      'UNCONFIGURED'
    );
  });

  it('fetches and maps public page name, verification status, and link', async () => {
    const fetchImpl = vi.fn(async () =>
      createResponse({
        id: '100012345678',
        name: 'Aarong',
        verification_status: 'verified',
        link: 'https://www.facebook.com/aarongbd',
      })
    );

    const provider = new MetaGraphProvider({
      accessToken: 'test-token',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.getPageInfo('aarongbd');

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(new URL(String(url)).pathname).toBe(
      `/${META_GRAPH_DEFAULT_API_VERSION}/aarongbd`
    );
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-token'
    );

    expect(result.status).toBe('OK');
    expect(result.configured).toBe(true);
    expect(result.page).toEqual({
      id: '100012345678',
      name: 'Aarong',
      verificationStatus: 'verified',
      isVerified: true,
      link: 'https://www.facebook.com/aarongbd',
    });
    expect(result.fetchedAt).toBeInstanceOf(Date);
  });

  it('returns an invalid reference result without making a request', async () => {
    const fetchImpl = vi.fn();
    const provider = new MetaGraphProvider({
      accessToken: 'token',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.getPageInfo('not a facebook page');

    expect(result.status).toBe('INVALID_REFERENCE');
    expect(result.configured).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns missing permission instead of throwing on authorization errors', async () => {
    const fetchImpl = vi.fn(async () =>
      createResponse(
        {
          error: {
            message:
              '(#200) Requires business_management permission to access this page',
            type: 'OAuthException',
            code: 200,
          },
        },
        403
      )
    );

    const provider = new MetaGraphProvider({
      accessToken: 'token',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.getPageInfo('aarongbd');

    expect(result.status).toBe('MISSING_PERMISSION');
    expect(result.errorCode).toBe(200);
    expect(result.page).toBeNull();
  });

  it('returns missing permission for expired or invalid access tokens', async () => {
    const fetchImpl = vi.fn(async () =>
      createResponse(
        {
          error: {
            message: 'Error validating access token: Session has expired',
            code: 190,
          },
        },
        401
      )
    );

    const provider = new MetaGraphProvider({
      accessToken: 'expired',
      fetchImpl: asFetch(fetchImpl),
    });

    expect((await provider.getPageInfo('aarongbd')).status).toBe(
      'MISSING_PERMISSION'
    );
  });

  it('returns not found for unknown pages', async () => {
    const fetchImpl = vi.fn(async () =>
      createResponse(
        {
          error: {
            message: 'Unsupported get request. Object does not exist',
            code: 803,
          },
        },
        404
      )
    );

    const provider = new MetaGraphProvider({
      accessToken: 'token',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.getPageInfo('missingpage');

    expect(result.status).toBe('NOT_FOUND');
    expect(result.errorCode).toBe(803);
  });

  it('returns an error result instead of throwing on network failures', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('socket hang up');
    });

    const provider = new MetaGraphProvider({
      accessToken: 'token',
      fetchImpl: asFetch(fetchImpl),
    });

    const result = await provider.getPageInfo('aarongbd');

    expect(result.status).toBe('ERROR');
    expect(result.errorMessage).toMatch(/network error/i);
  });

  it('builds a provider from the META_ACCESS_TOKEN environment value', () => {
    const provider = metaGraphProviderFromEnv({
      META_ACCESS_TOKEN: 'env-token',
    });

    expect(provider.isConfigured()).toBe(true);

    const unconfigured = metaGraphProviderFromEnv({});
    expect(unconfigured.isConfigured()).toBe(false);
  });
});
