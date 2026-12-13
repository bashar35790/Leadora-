import { describe, expect, it, vi } from 'vitest';
import { WebsiteStatus } from '@dokanmela/shared';
import { SsrfError } from '../utils/ssrf-guard.js';
import type { SafeHttpProbeResult } from './safe-http.service.js';
import {
  WebsiteCheckerService,
  extractHtmlMetaContents,
  extractHtmlTitle,
  findParkedDomainKeyword,
  matchBusinessIdentity,
  type WebsiteProbe,
} from './website-checker.service.js';

const NOW = new Date('2026-12-13T12:00:00.000Z');

function makeProbe(
  overrides: Partial<SafeHttpProbeResult> = {}
): SafeHttpProbeResult {
  return {
    requestedUrl: 'https://rongdhonu.com/',
    finalUrl: 'https://rongdhonu.com/',
    method: 'GET',
    outcome: 'OK',
    status: 200,
    ok: true,
    headers: {},
    contentType: 'text/html; charset=utf-8',
    body: [
      '<html>',
      '<head>',
      '<title>Rongdhonu Boutique — Dhaka</title>',
      '<meta name="description" content="Handmade clothing from Dhaka" />',
      '</head>',
      '<body></body>',
      '</html>',
    ].join(''),
    truncated: false,
    bytesRead: 120,
    redirects: 0,
    redirectChain: [],
    timedOut: false,
    durationMs: 42,
    error: null,
    ...overrides,
  };
}

function createService(result: SafeHttpProbeResult | Error = makeProbe()) {
  const probe = vi.fn<WebsiteProbe['probe']>().mockImplementation(async () => {
    if (result instanceof Error) {
      throw result;
    }

    return result;
  });
  const service = new WebsiteCheckerService({ http: { probe } });

  return { service, probe };
}

describe('WebsiteCheckerService candidate discovery', () => {
  it('returns NO_WEBSITE_FOUND when no candidate URL was discovered', async () => {
    const { service, probe } = createService();

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('NO_CANDIDATE');
    expect(result.websiteUrl).toBeNull();
    expect(result.normalizedDomain).toBeNull();
    expect(result.checkedAt).toBe(NOW);
    expect(result.evidenceSnippet).toMatch(/No candidate website URL/i);
    expect(result.candidates).toEqual([]);
    expect(probe).not.toHaveBeenCalled();
  });

  it('catalogs Facebook and Daraz links as social profiles only', async () => {
    const facebook = createService();
    const facebookResult = await facebook.service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl:
        'https://m.facebook.com/rongdhonuboutique?ref=page_internal',
      now: NOW,
    });

    expect(facebookResult.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(facebookResult.reason).toBe('SOCIAL_OR_MARKETPLACE_ONLY');
    expect(facebookResult.candidates[0]?.platform).toBe('FACEBOOK');
    expect(facebookResult.candidates[0]?.profileIdentifier).toBe(
      'rongdhonuboutique'
    );
    expect(facebookResult.evidenceSnippet).toContain('Facebook');
    expect(facebookResult.checkedAt).toBe(NOW);
    expect(facebookResult.candidates[0]?.checkedAt).toBe(NOW);
    expect(facebook.probe).not.toHaveBeenCalled();

    const daraz = createService();
    const darazResult = await daraz.service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://www.daraz.com.bd/shop/rongdhonu-boutique',
      now: NOW,
    });

    expect(darazResult.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(darazResult.reason).toBe('SOCIAL_OR_MARKETPLACE_ONLY');
    expect(darazResult.candidates[0]?.platform).toBe('DARAZ');
    expect(darazResult.candidates[0]?.profileIdentifier).toBe(
      'rongdhonu-boutique'
    );
    expect(darazResult.evidenceSnippet).toContain('Daraz');
    expect(daraz.probe).not.toHaveBeenCalled();
  });

  it('deduplicates repeated candidate URLs and keeps the first occurrence', async () => {
    const { service, probe } = createService();

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      candidateUrls: [' https://RONGDHONU.com/ ', 'https://rongdhonu.com/'],
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(result.candidates).toHaveLength(1);
  });
});

describe('WebsiteCheckerService DNS and network failures', () => {
  it('maps a DNS failure to NO_WEBSITE_FOUND', async () => {
    const { service } = createService(
      new SsrfError(
        'DNS resolution failed for missing-brand.com',
        'DNS_FAILURE',
        'missing-brand.com'
      )
    );

    const result = await service.check({
      businessName: 'Missing Brand',
      candidateUrl: 'https://missing-brand.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('DNS_NOT_FOUND');
    expect(result.candidates[0]?.error).toContain('DNS resolution failed');
    expect(result.evidenceSnippet).toContain('DNS resolution failed');
    expect(result.checkedAt).toBe(NOW);
  });

  it('maps a timeout to UNKNOWN', async () => {
    const { service } = createService(
      makeProbe({
        outcome: 'TIMEOUT',
        timedOut: true,
        status: null,
        body: null,
        error: 'Request timed out after 5000ms',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('TIMEOUT');
    expect(result.evidenceSnippet).toContain('timed out');
    expect(result.checkedAt).toBe(NOW);
  });

  it('maps a network error to UNKNOWN', async () => {
    const { service } = createService(
      makeProbe({
        outcome: 'NETWORK_ERROR',
        status: null,
        body: null,
        error: 'ECONNRESET',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('NETWORK_ERROR');
    expect(result.candidates[0]?.error).toBe('ECONNRESET');
  });

  it('maps an SSRF block to UNKNOWN instead of claiming no website', async () => {
    const { service } = createService(
      new SsrfError(
        'Blocked SSRF target: 127.0.0.1 resolves to a non-public address',
        'BLOCKED_ADDRESS',
        '127.0.0.1'
      )
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://127.0.0.1/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('SSRF_BLOCKED');
    expect(result.evidenceSnippet).toMatch(/Blocked SSRF target/i);
  });

  it('rejects malformed candidate URLs without probing', async () => {
    const { service, probe } = createService();

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'not a url',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('INVALID_URL');
    expect(probe).not.toHaveBeenCalled();
  });

  it('rejects non-http protocols without probing', async () => {
    const { service, probe } = createService();

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'ftp://rongdhonu.com/site',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('INVALID_URL');
    expect(probe).not.toHaveBeenCalled();
  });
});

describe('WebsiteCheckerService parked domain detection', () => {
  it('detects parked domain keywords and records a snippet', async () => {
    const { service } = createService(
      makeProbe({
        body: [
          '<html><head><title>Rongdhonu</title></head>',
          '<body>This domain is for sale. Buy this domain today.</body></html>',
        ].join(''),
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('PARKED_DOMAIN');
    expect(result.evidenceSnippet?.toLowerCase()).toContain(
      'domain is for sale'
    );
    expect(result.checkedAt).toBe(NOW);
    expect(result.candidates[0]?.checkedAt).toBe(NOW);
  });

  it('ignores parked keywords inside script and style content', async () => {
    const { service } = createService(
      makeProbe({
        body: [
          '<html><head><title>Rongdhonu Boutique</title>',
          '<style>.hero::after{content:"domain for sale";}</style>',
          '<script>const banner = "buy this domain";</script>',
          '</head><body>Handmade clothing in Dhaka.</body></html>',
        ].join(''),
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.reason).toBe('VERIFIED_BRANDED_SITE');
  });

  it('prioritizes parked evidence even on an HTTP error page', async () => {
    const { service } = createService(
      makeProbe({
        status: 404,
        ok: false,
        body: '<html><body>This domain has expired. Renew your domain.</body></html>',
      })
    );

    const result = await service.check({
      businessName: 'Expired Brand',
      candidateUrl: 'https://expired-brand.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('PARKED_DOMAIN');
    expect(result.evidenceSnippet?.toLowerCase()).toContain('expired');
  });
});

describe('WebsiteCheckerService website verification', () => {
  it('verifies a public branded HTML site and records probe evidence', async () => {
    const { service } = createService(
      makeProbe({
        finalUrl: 'https://www.rongdhonu.com.bd/',
        redirects: 2,
        redirectChain: [
          {
            from: 'https://rongdhonu.com/',
            to: 'https://www.rongdhonu.com.bd/',
            status: 301,
          },
        ],
        durationMs: 87,
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.reason).toBe('VERIFIED_BRANDED_SITE');
    expect(result.websiteUrl).toBe('https://www.rongdhonu.com.bd/');
    expect(result.normalizedDomain).toBe('rongdhonu.com.bd');
    expect(result.evidenceSnippet).toContain('Rongdhonu Boutique');
    expect(result.evidenceUrl).toBe('https://www.rongdhonu.com.bd/');
    expect(result.checkedAt).toBe(NOW);
    expect(result.candidates[0]?.httpStatus).toBe(200);
    expect(result.candidates[0]?.redirects).toBe(2);
    expect(result.candidates[0]?.durationMs).toBe(87);
    expect(result.candidates[0]?.matchedBusinessTokens).toContain('rongdhonu');
    expect(result.candidates[0]?.title).toContain('Rongdhonu Boutique');
  });

  it('matches a Bangla business name against a Bangla page title', async () => {
    const { service } = createService(
      makeProbe({
        body: [
          '<html><head><title>রংধনু বুটিক | ঢাকা</title></head>',
          '<body></body></html>',
        ].join(''),
      })
    );

    const result = await service.check({
      businessName: 'রংধনু বুটিক',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.candidates[0]?.matchedBusinessTokens).toEqual([
      'রংধনু',
      'বুটিক',
    ]);
  });

  it('ignores generic descriptors when matching brand tokens', async () => {
    const { service } = createService(
      makeProbe({
        body: '<html><head><title>Rongdhonu</title></head></html>',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.candidates[0]?.matchedBusinessTokens).toEqual(['rongdhonu']);
  });

  it('accepts an identity match found in meta tags', async () => {
    const { service } = createService(
      makeProbe({
        body: [
          '<html><head><title>Home</title>',
          '<meta property="og:site_name" content="Rongdhonu Boutique" />',
          '<meta name="description" content="Dhaka fashion house" />',
          '</head></html>',
        ].join(''),
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.candidates[0]?.matchedBusinessTokens).toContain('rongdhonu');
  });
});

describe('WebsiteCheckerService unverifiable pages', () => {
  it('returns UNKNOWN when a 200 page has no identity match', async () => {
    const { service } = createService(
      makeProbe({
        body: '<html><head><title>Unrelated Store</title></head></html>',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('IDENTITY_MISMATCH');
    expect(result.candidates[0]?.missingBusinessTokens).toContain('rongdhonu');
  });

  it('returns UNKNOWN when HTML has no title', async () => {
    const { service } = createService(
      makeProbe({
        body: '<html><body><h1>Rongdhonu Boutique</h1></body></html>',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('MISSING_TITLE');
  });

  it('returns UNKNOWN for a non-HTML response', async () => {
    const { service } = createService(
      makeProbe({
        contentType: 'application/pdf',
        body: '%PDF-1.7',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('NON_HTML_RESPONSE');
  });

  it('returns UNKNOWN for a 5xx server error', async () => {
    const { service } = createService(
      makeProbe({
        status: 503,
        ok: false,
        body: '<html><title>Service unavailable</title></html>',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('HTTP_ERROR');
    expect(result.candidates[0]?.httpStatus).toBe(503);
  });

  it('returns UNKNOWN when redirects exceed the configured cap', async () => {
    const { service } = createService(
      makeProbe({
        outcome: 'TOO_MANY_REDIRECTS',
        status: 302,
        body: null,
        error: 'Exceeded the maximum of 3 redirects',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.com/',
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('TOO_MANY_REDIRECTS');
  });
});

describe('WebsiteCheckerService multiple candidates', () => {
  it('returns the first verified site when social links and a site are present', async () => {
    const { service, probe } = createService();

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrls: [
        'https://facebook.com/rongdhonuboutique',
        'https://rongdhonu.com/',
      ],
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(result.candidates).toHaveLength(2);
    expect(result.candidates[0]?.reason).toBe('SOCIAL_OR_MARKETPLACE_ONLY');
    expect(result.candidates[1]?.status).toBe(WebsiteStatus.HAS_WEBSITE);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('reports parked evidence when a site is parked and a social link exists', async () => {
    const { service } = createService(
      makeProbe({
        body: '<html><body>This domain is for sale.</body></html>',
      })
    );

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrls: [
        'https://rongdhonu.com/',
        'https://facebook.com/rongdhonuboutique',
      ],
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('PARKED_DOMAIN');
    expect(result.evidenceSnippet?.toLowerCase()).toContain(
      'domain is for sale'
    );
    expect(result.evidenceUrl).toBe('https://rongdhonu.com/');
  });

  it('keeps the first candidate as evidence when every candidate is social', async () => {
    const { service, probe } = createService();

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrls: [
        'https://facebook.com/rongdhonuboutique',
        'https://www.daraz.com.bd/shop/rongdhonu-boutique',
      ],
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
    expect(result.reason).toBe('SOCIAL_OR_MARKETPLACE_ONLY');
    expect(result.evidenceUrl).toBe('https://facebook.com/rongdhonuboutique');
    expect(result.evidenceSnippet).toContain('Facebook');
    expect(probe).not.toHaveBeenCalled();
  });

  it('reports UNKNOWN when any independent candidate cannot be verified', async () => {
    const probe = vi
      .fn<WebsiteProbe['probe']>()
      .mockResolvedValueOnce(
        makeProbe({
          outcome: 'TIMEOUT',
          timedOut: true,
          status: null,
          body: null,
        })
      )
      .mockRejectedValueOnce(
        new SsrfError(
          'DNS resolution failed for missing-brand.com',
          'DNS_FAILURE',
          'missing-brand.com'
        )
      );
    const service = new WebsiteCheckerService({ http: { probe } });

    const result = await service.check({
      businessName: 'Rongdhonu Boutique',
      candidateUrls: ['https://slow-brand.com/', 'https://missing-brand.com/'],
      now: NOW,
    });

    expect(result.status).toBe(WebsiteStatus.UNKNOWN);
    expect(result.reason).toBe('TIMEOUT');
    expect(result.candidates).toHaveLength(2);
  });
});

describe('WebsiteCheckerService helpers', () => {
  it('extracts and decodes HTML titles', () => {
    expect(
      extractHtmlTitle(
        '<html><head><title> Rongdhonu &amp; Co </title></head></html>'
      )
    ).toBe('Rongdhonu & Co');
    expect(extractHtmlTitle('<html><head></head></html>')).toBeNull();
  });

  it('extracts relevant meta tags', () => {
    const html = [
      '<meta property="og:site_name" content="Rongdhonu Boutique" />',
      '<meta name="description" content="Handmade clothing" />',
      '<meta name="viewport" content="width=device-width" />',
    ].join('');

    expect(extractHtmlMetaContents(html)).toEqual([
      'Rongdhonu Boutique',
      'Handmade clothing',
    ]);
  });

  it('finds parked domain keywords and identity matches deterministically', () => {
    expect(
      findParkedDomainKeyword('Welcome. This domain is for sale today.')
        ?.keyword
    ).toBe('this domain is for sale');
    expect(findParkedDomainKeyword('A real storefront')).toBeNull();

    const match = matchBusinessIdentity('Rongdhonu Boutique', 'Rongdhonu', []);
    expect(match.matches).toBe(true);
    expect(match.matchedTokens).toEqual(['rongdhonu']);

    const mismatch = matchBusinessIdentity(
      'Rongdhonu Boutique',
      'Unrelated Store',
      []
    );
    expect(mismatch.matches).toBe(false);
    expect(mismatch.missingTokens).toEqual(['rongdhonu']);
  });
});
