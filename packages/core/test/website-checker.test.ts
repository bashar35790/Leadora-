import { describe, expect, it, vi } from 'vitest';
import { WebsiteStatus } from '@dokanmela/shared';
import { SafeHttpService } from '../src/services/safe-http.service.js';
import {
  MAX_EVIDENCE_SNIPPET_LENGTH,
  WebsiteCheckerService,
} from '../src/services/website-checker.service.js';
import { SsrfGuard, type HostnameResolver } from '../src/utils/ssrf-guard.js';

const NOW = new Date('2026-12-13T12:00:00.000Z');

const PUBLIC_ADDRESS = '93.184.216.34';

/**
 * Hostnames that resolve to non-public addresses, plus a hostname whose DNS
 * lookup fails. Everything else resolves to a stable public address so the
 * tests never touch the network.
 */
const RESOLUTIONS: Record<string, string | null> = {
  'internal.example': '10.0.0.5',
  'metadata.example': '169.254.169.254',
  'loopback.example': '127.0.0.1',
  'missing.example': null,
};

const integrationResolver: HostnameResolver = async hostname => {
  const resolved = RESOLUTIONS[hostname];

  if (resolved === null) {
    throw new Error(`ENOTFOUND ${hostname}`);
  }

  return [{ address: resolved ?? PUBLIC_ADDRESS, family: 4 }];
};

function asFetch(fn: ReturnType<typeof vi.fn>): typeof fetch {
  return fn as unknown as typeof fetch;
}

function createChecker(
  fetchImpl: ReturnType<typeof vi.fn>,
  options: { timeoutMs?: number; maxRedirects?: number } = {}
): WebsiteCheckerService {
  return new WebsiteCheckerService({
    http: new SafeHttpService({
      fetchImpl: asFetch(fetchImpl),
      guard: new SsrfGuard({ resolver: integrationResolver }),
      timeoutMs: options.timeoutMs ?? 100,
      maxRedirects: options.maxRedirects,
    }),
  });
}

function html(
  body: string,
  init: { status?: number; contentType?: string } = {}
): Response {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': init.contentType ?? 'text/html; charset=utf-8' },
  });
}

function brandedHomepage(): Response {
  return html(
    [
      '<html><head>',
      '<title>Rongdhonu Boutique — Dhaka</title>',
      '<meta name="description" content="Handmade clothing from Dhaka" />',
      '</head><body><h1>Welcome</h1></body></html>',
    ].join('')
  );
}

describe('WebsiteCheckerService SSRF firewall integration', () => {
  it('blocks private IPv4 candidates before any request is made', async () => {
    const fetchImpl = vi.fn();
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'http://10.0.0.1/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('SSRF_BLOCKED');
    expect(result.evidenceSnippet).toMatch(/blocked ssrf target/i);
    expect(result.candidates[0]?.error).toMatch(/non-public address/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('blocks cloud metadata addresses before any request is made', async () => {
    const fetchImpl = vi.fn();
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'http://169.254.169.254/latest/meta-data/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('SSRF_BLOCKED');
    expect(result.candidates[0]?.error).toContain('169.254.169.254');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects IPv6 loopback candidates without probing', async () => {
    const fetchImpl = vi.fn();
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'http://[::1]/',
      now: NOW,
    });

    // The domain classifier rejects bracket-only hosts before the SSRF guard
    // is reached; either way the loopback target must never be fetched.
    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('INVALID_URL');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('blocks internal hostnames without consulting DNS', async () => {
    const resolver = vi.fn<HostnameResolver>(integrationResolver);
    const fetchImpl = vi.fn();
    const checker = new WebsiteCheckerService({
      http: new SafeHttpService({
        fetchImpl: asFetch(fetchImpl),
        guard: new SsrfGuard({ resolver }),
        timeoutMs: 100,
      }),
    });

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'http://metadata.google.internal/computeMetadata/v1/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('SSRF_BLOCKED');
    expect(result.candidates[0]?.error).toMatch(/internal hostname/i);
    expect(resolver).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('blocks public hostnames that resolve to private addresses', async () => {
    const fetchImpl = vi.fn();
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://internal.example/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('SSRF_BLOCKED');
    expect(result.candidates[0]?.error).toContain('internal.example');
    expect(result.candidates[0]?.error).toContain('10.0.0.5');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('blocks redirects from a public site to a private address', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/admin' },
        })
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('SSRF_BLOCKED');
    expect(result.candidates[0]?.error).toMatch(/blocked ssrf target/i);
    // Only the public redirect response was fetched; the private target never was.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('blocks redirects to the cloud metadata endpoint', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 307,
          headers: { location: 'http://169.254.169.254/latest/meta-data' },
        })
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('SSRF_BLOCKED');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('treats a DNS failure as no website without probing', async () => {
    const fetchImpl = vi.fn();
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://missing.example/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('DNS_NOT_FOUND');
    expect(result.evidenceSnippet).toMatch(/DNS resolution failed/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('WebsiteCheckerService status classification integration', () => {
  it('verifies a public branded site and records probe evidence', async () => {
    const fetchImpl = vi.fn(async () => brandedHomepage());
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.reason).toBe('VERIFIED_BRANDED_SITE');
    expect(result.websiteUrl).toBe('https://rongdhonu.com/');
    expect(result.normalizedDomain).toBe('rongdhonu.com');
    expect(result.evidenceSnippet).toContain('Rongdhonu Boutique');
    expect(result.evidenceSnippet).toContain('Handmade clothing');
    expect(result.evidenceUrl).toBe('https://rongdhonu.com/');
    expect(result.checkedAt).toBe(NOW);

    const candidate = result.candidates[0];
    expect(candidate?.httpStatus).toBe(200);
    expect(candidate?.contentType).toContain('text/html');
    expect(candidate?.checkedAt).toBe(NOW);
    expect(candidate?.durationMs).toBeTypeOf('number');
    expect(candidate?.matchedBusinessTokens).toContain('rongdhonu');
  });

  it('verifies a branded site reached through a validated redirect', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 301,
          headers: { location: 'https://www.rongdhonu.com.bd/' },
        })
      )
      .mockResolvedValueOnce(brandedHomepage());
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.websiteUrl).toBe('https://www.rongdhonu.com.bd/');
    expect(result.evidenceUrl).toBe('https://www.rongdhonu.com.bd/');
    expect(result.normalizedDomain).toBe('rongdhonu.com.bd');
    expect(result.candidates[0]?.redirects).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('classifies a 5xx response as UNKNOWN with HTTP evidence', async () => {
    const fetchImpl = vi.fn(async () =>
      html('<html><title>Service unavailable</title></html>', { status: 503 })
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('HTTP_ERROR');
    expect(result.candidates[0]?.httpStatus).toBe(503);
    expect(result.evidenceSnippet).toContain('503');
  });

  it('classifies a non-HTML response as UNKNOWN', async () => {
    const fetchImpl = vi.fn(async () =>
      html('%PDF-1.7', { contentType: 'application/pdf' })
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('NON_HTML_RESPONSE');
    expect(result.evidenceSnippet).toContain('application/pdf');
  });

  it('classifies a page without a title as UNKNOWN', async () => {
    const fetchImpl = vi.fn(async () =>
      html('<html><body><h1>Rongdhonu Boutique</h1></body></html>')
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('MISSING_TITLE');
  });

  it('classifies an unrelated page as an identity mismatch', async () => {
    const fetchImpl = vi.fn(async () =>
      html('<html><head><title>Unrelated Store</title></head></html>')
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('IDENTITY_MISMATCH');
    expect(result.candidates[0]?.missingBusinessTokens).toContain('rongdhonu');
  });

  it('classifies a timeout as UNKNOWN and records the timeout evidence', async () => {
    const fetchImpl = vi.fn(() => new Promise<Response>(() => undefined));
    const checker = createChecker(fetchImpl, { timeoutMs: 10 });

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://slow-brand.example/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('TIMEOUT');
    expect(result.candidates[0]?.httpStatus).toBeNull();
    expect(result.evidenceSnippet).toMatch(/timed out/i);
  });

  it('classifies a network failure as UNKNOWN', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNRESET');
    });
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('NETWORK_ERROR');
    expect(result.candidates[0]?.error).toBe('ECONNRESET');
    expect(result.evidenceSnippet).toContain('ECONNRESET');
  });

  it('classifies a redirect loop as too many redirects', async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://rongdhonu.com/loop' },
        })
    );
    const checker = createChecker(fetchImpl, { maxRedirects: 2 });

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('TOO_MANY_REDIRECTS');
    expect(result.candidates[0]?.redirects).toBe(2);
    expect(result.evidenceSnippet).toMatch(/maximum of 2 redirects/i);
  });
});

describe('WebsiteCheckerService parked domain integration', () => {
  it('classifies a parked domain page and records the offending snippet', async () => {
    const fetchImpl = vi.fn(async () =>
      html(
        [
          '<html><head><title>Rongdhonu Boutique</title></head>',
          '<body>This domain is for sale. Make an offer today.</body></html>',
        ].join('')
      )
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('PARKED_DOMAIN');
    expect(result.websiteUrl).toBeNull();
    expect(result.evidenceSnippet?.toLowerCase()).toContain(
      'this domain is for sale'
    );
    expect(result.checkedAt).toBe(NOW);
    expect(result.candidates[0]?.checkedAt).toBe(NOW);
  });

  it('detects parked keywords case-insensitively after a redirect', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: 'https://www.rongdhonu.com/' },
        })
      )
      .mockResolvedValueOnce(
        html('<html><body>BUY THIS DOMAIN — premium listing</body></html>')
      );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('PARKED_DOMAIN');
    expect(result.evidenceUrl).toBe('https://www.rongdhonu.com/');
    expect(result.evidenceSnippet?.toLowerCase()).toContain('buy this domain');
  });

  it('does not treat parked keywords in scripts or styles as a parked site', async () => {
    const fetchImpl = vi.fn(async () =>
      html(
        [
          '<html><head><title>Rongdhonu Boutique</title>',
          '<style>.offer::after{content:"domain is for sale";}</style>',
          '<script>window.copy = "buy this domain";</script>',
          '</head><body>Handmade clothing in Dhaka.</body></html>',
        ].join('')
      )
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.reason).toBe('VERIFIED_BRANDED_SITE');
  });

  it('prefers parked evidence over a social profile link', async () => {
    const fetchImpl = vi.fn(async () =>
      html('<html><body>This domain has expired.</body></html>')
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrls: [
        'https://rongdhonu.com/',
        'https://facebook.com/rongdhonuboutique',
      ],
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('PARKED_DOMAIN');
    expect(result.evidenceUrl).toBe('https://rongdhonu.com/');
    expect(result.evidenceSnippet?.toLowerCase()).toContain('expired');
    expect(result.candidates[1]?.httpStatus).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('WebsiteCheckerService evidence recording integration', () => {
  it('caps long evidence snippets at the documented maximum', async () => {
    const longTitle = `Rongdhonu Boutique ${'x'.repeat(400)}`;
    const fetchImpl = vi.fn(async () =>
      html(`<html><head><title>${longTitle}</title></head></html>`)
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.evidenceSnippet).not.toBeNull();
    expect(result.evidenceSnippet!.length).toBeLessThanOrEqual(
      MAX_EVIDENCE_SNIPPET_LENGTH
    );
    expect(result.evidenceSnippet!.endsWith('…')).toBe(true);
  });

  it('records deterministic timestamps on every candidate and aggregate', async () => {
    const fetchImpl = vi.fn(async () => brandedHomepage());
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrls: [
        'https://facebook.com/rongdhonuboutique',
        'https://rongdhonu.com/',
      ],
      now: NOW,
    });

    expect(result.checkedAt).toBe(NOW);
    expect(result.candidates).toHaveLength(2);
    expect(
      result.candidates.every(candidate => candidate.checkedAt === NOW)
    ).toBe(true);
  });

  it('records probe diagnostics for a failure candidate', async () => {
    const fetchImpl = vi.fn(async () =>
      html('<html><title>Rongdhonu Boutique</title></html>', { status: 500 })
    );
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    const candidate = result.candidates[0];
    expect(candidate?.candidateUrl).toBe('https://rongdhonu.com/');
    expect(candidate?.finalUrl).toBe('https://rongdhonu.com/');
    expect(candidate?.httpStatus).toBe(500);
    expect(candidate?.title).toBe('Rongdhonu Boutique');
    expect(candidate?.error).toBeNull();
    expect(result.evidenceSnippet).toContain('HTTP 500');
    expect(candidate?.durationMs).toBeTypeOf('number');
  });

  it('accepts a branded site while preserving the rejected social candidate', async () => {
    const fetchImpl = vi.fn(async () => brandedHomepage());
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrls: [
        'https://facebook.com/rongdhonuboutique',
        'https://rongdhonu.com/',
      ],
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.candidates[0]?.reason).toBe('SOCIAL_OR_MARKETPLACE_ONLY');
    expect(result.candidates[0]?.platform).toBe('FACEBOOK');
    expect(result.candidates[1]?.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects non-http candidates as invalid without probing', async () => {
    const fetchImpl = vi.fn();
    const checker = createChecker(fetchImpl);

    const result = await checker.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'ftp://rongdhonu.com/site',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('INVALID_URL');
    expect(result.evidenceSnippet).toMatch(/invalid candidate website url/i);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
