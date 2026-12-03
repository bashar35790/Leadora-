import { describe, expect, it, vi } from 'vitest';
import {
  SAFE_HTTP_MAX_REDIRECTS,
  SAFE_HTTP_MAX_RESPONSE_BYTES,
  SAFE_HTTP_TIMEOUT_MS,
  SafeHttpService,
} from '../src/services/safe-http.service.js';
import {
  SsrfGuard,
  type HostnameResolver,
} from '../src/utils/ssrf-guard.js';

function asFetch(fn: ReturnType<typeof vi.fn>): typeof fetch {
  return fn as unknown as typeof fetch;
}

const publicResolver: HostnameResolver = async () => [
  { address: '93.184.216.34', family: 4 },
];

function createService(
  fetchImpl: ReturnType<typeof vi.fn>,
  options: {
    timeoutMs?: number;
    maxRedirects?: number;
    maxBytes?: number;
    resolver?: HostnameResolver;
  } = {}
): SafeHttpService {
  return new SafeHttpService({
    fetchImpl: asFetch(fetchImpl),
    guard: new SsrfGuard({ resolver: options.resolver ?? publicResolver }),
    timeoutMs: options.timeoutMs,
    maxRedirects: options.maxRedirects,
    maxBytes: options.maxBytes,
  });
}

describe('SafeHttpService defaults', () => {
  it('exposes the documented security limits', () => {
    expect(SAFE_HTTP_TIMEOUT_MS).toBe(5000);
    expect(SAFE_HTTP_MAX_REDIRECTS).toBe(3);
    expect(SAFE_HTTP_MAX_RESPONSE_BYTES).toBe(2 * 1024 * 1024);
  });
});

describe('SafeHttpService.probe', () => {
  it('returns a timeout result when a request does not complete', async () => {
    const fetchImpl = vi.fn(
      () => new Promise<Response>(() => undefined)
    );
    const service = createService(fetchImpl, { timeoutMs: 10 });

    const result = await service.probe('https://example.com/');

    expect(result.outcome).toBe('TIMEOUT');
    expect(result.timedOut).toBe(true);
    expect(result.status).toBeNull();
    expect(result.error).toMatch(/timed out/i);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('caps the response body at the byte limit and flags truncation', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('x'.repeat(32), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
    );
    const service = createService(fetchImpl, { maxBytes: 8 });

    const result = await service.probe('https://example.com/');

    expect(result.outcome).toBe('OK');
    expect(result.status).toBe(200);
    expect(result.body).toBe('xxxxxxxx');
    expect(result.bytesRead).toBe(8);
    expect(result.truncated).toBe(true);
  });

  it('does not truncate bodies within the byte limit', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response('hello', {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        })
    );
    const service = createService(fetchImpl);

    const result = await service.probe('https://example.com/');

    expect(result.body).toBe('hello');
    expect(result.bytesRead).toBe(5);
    expect(result.truncated).toBe(false);
    expect(result.contentType).toBe('text/plain');
    expect(result.headers['content-type']).toBe('text/plain');
  });

  it('follows validated redirects and records the chain', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 301,
          headers: { location: 'https://example.com/final' },
        })
      )
      .mockResolvedValueOnce(
        new Response('<html><title>Final</title></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      );

    const resolver = vi.fn<HostnameResolver>(async () => [
      { address: '93.184.216.34', family: 4 },
    ]);
    const service = createService(fetchImpl, { resolver });

    const result = await service.probe('http://start.example.com/');

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.outcome).toBe('OK');
    expect(result.status).toBe(200);
    expect(result.finalUrl).toBe('https://example.com/final');
    expect(result.redirects).toBe(1);
    expect(result.redirectChain).toEqual([
      {
        from: 'http://start.example.com/',
        to: 'https://example.com/final',
        status: 301,
      },
    ]);
    expect(result.body).toContain('<title>Final</title>');
    expect(resolver).toHaveBeenCalledWith('start.example.com');
    expect(resolver).toHaveBeenCalledWith('example.com');
  });

  it('stops after the maximum number of redirects', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://93.184.216.34/loop' },
        })
    );
    const service = createService(fetchImpl, { maxRedirects: 3 });

    const result = await service.probe('http://93.184.216.34/start');

    expect(result.outcome).toBe('TOO_MANY_REDIRECTS');
    expect(result.status).toBe(302);
    expect(result.redirects).toBe(3);
    expect(result.error).toMatch(/maximum of 3 redirects/i);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('rejects redirects to private or metadata addresses', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data' },
        })
    );
    const service = createService(fetchImpl);

    await expect(
      service.probe('http://93.184.216.34/start')
    ).rejects.toMatchObject({
      name: 'SsrfError',
      reason: 'BLOCKED_ADDRESS',
    });
  });

  it('rejects redirects that switch to an unsupported protocol', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'ftp://example.com/file' },
        })
    );
    const service = createService(fetchImpl);

    await expect(
      service.probe('http://93.184.216.34/start')
    ).rejects.toMatchObject({
      name: 'SsrfError',
      reason: 'UNSUPPORTED_PROTOCOL',
    });
  });

  it('rejects unsupported protocols and private targets before fetching', async () => {
    const fetchImpl = vi.fn();
    const service = createService(fetchImpl);

    await expect(service.probe('ftp://example.com/')).rejects.toMatchObject({
      reason: 'UNSUPPORTED_PROTOCOL',
    });

    await expect(service.probe('http://10.0.0.1/')).rejects.toMatchObject({
      reason: 'BLOCKED_ADDRESS',
    });

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('returns a network error result instead of throwing on fetch failure', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNRESET');
    });
    const service = createService(fetchImpl);

    const result = await service.probe('https://example.com/');

    expect(result.outcome).toBe('NETWORK_ERROR');
    expect(result.timedOut).toBe(false);
    expect(result.status).toBeNull();
    expect(result.error).toBe('ECONNRESET');
  });

  it('does not read a body for HEAD requests', async () => {
    const fetchImpl = vi.fn(
      async () => new Response(null, { status: 200 })
    );
    const service = createService(fetchImpl);

    const result = await service.probe('https://example.com/', {
      method: 'HEAD',
    });

    expect(result.method).toBe('HEAD');
    expect(result.status).toBe(200);
    expect(result.body).toBe('');
    expect(result.bytesRead).toBe(0);
    expect(result.truncated).toBe(false);
  });

  it('sends the default user agent and allowlisted request headers', async () => {
    const fetchImpl = vi.fn(
      async () => new Response('ok', { status: 200 })
    );
    const service = createService(fetchImpl);

    await service.probe('https://example.com/', {
      headers: { 'X-Probe': 'website-check' },
    });

    const init = fetchImpl.mock.calls[0][1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['User-Agent']).toContain('DokanMelaLeadFinder');
    expect(headers['X-Probe']).toBe('website-check');
    expect(init.redirect).toBe('manual');
  });
});
