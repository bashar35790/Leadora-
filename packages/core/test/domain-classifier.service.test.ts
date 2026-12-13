import { describe, expect, it } from 'vitest';
import {
  DOMAIN_PLATFORMS,
  DomainClassifierService,
  classifyDomain,
  isIndependentWebsiteUrl,
  isSocialOrMarketplaceUrl,
  normalizeWebsiteDomain,
} from '../src/services/domain-classifier.service.js';

describe('DOMAIN_PLATFORMS', () => {
  it('covers the documented social and marketplace platforms', () => {
    const platforms = DOMAIN_PLATFORMS.map(item => item.platform);

    expect(platforms).toEqual([
      'FACEBOOK',
      'INSTAGRAM',
      'TIKTOK',
      'YOUTUBE',
      'DARAZ',
      'BIKROY',
    ]);
  });
});

describe('classifyDomain social platforms', () => {
  it('classifies canonical and mobile Facebook URLs as social profiles', () => {
    const result = classifyDomain(
      'https://m.facebook.com/AarongBD/?ref=page_internal'
    );

    expect(result.category).toBe('SOCIAL');
    expect(result.platform).toBe('FACEBOOK');
    expect(result.platformLabel).toBe('Facebook');
    expect(result.domain).toBe('facebook.com');
    expect(result.profileIdentifier).toBe('aarongbd');
    expect(result.isSocialProfile).toBe(true);
    expect(result.isMarketplace).toBe(false);
    expect(result.isSocialOrMarketplace).toBe(true);
    expect(result.isIndependentWebsite).toBe(false);
    expect(result.url).toBe(
      'https://m.facebook.com/AarongBD/?ref=page_internal'
    );
  });

  it('accepts Facebook aliases and protocol-less input', () => {
    const result = classifyDomain('fb.com/aarongbd');

    expect(result.platform).toBe('FACEBOOK');
    expect(result.hostname).toBe('fb.com');
    expect(result.profileIdentifier).toBe('aarongbd');
  });

  it('keeps Facebook share routes cataloged without a page identifier', () => {
    const result = classifyDomain(
      'https://www.facebook.com/share/abc123/?mibextid=xyz'
    );

    expect(result.platform).toBe('FACEBOOK');
    expect(result.profileIdentifier).toBeNull();
  });

  it('classifies Instagram profiles and ignores post routes', () => {
    const profile = classifyDomain('https://instagram.com/Brand.BD/?hl=en');
    const post = classifyDomain('https://www.instagram.com/p/Cabc123/');

    expect(profile.platform).toBe('INSTAGRAM');
    expect(profile.profileIdentifier).toBe('brand.bd');
    expect(post.platform).toBe('INSTAGRAM');
    expect(post.profileIdentifier).toBeNull();
  });

  it('classifies TikTok handles', () => {
    const result = classifyDomain('https://www.tiktok.com/@shop.bd');

    expect(result.platform).toBe('TIKTOK');
    expect(result.category).toBe('SOCIAL');
    expect(result.profileIdentifier).toBe('shop.bd');
  });

  it('classifies YouTube handles, channels, and short links', () => {
    const handle = classifyDomain('https://youtube.com/@BrandBD');
    const channel = classifyDomain('https://www.youtube.com/channel/UC123abc');
    const shortLink = classifyDomain('https://youtu.be/abc123');

    expect(handle.platform).toBe('YOUTUBE');
    expect(handle.profileIdentifier).toBe('brandbd');
    expect(channel.profileIdentifier).toBe('uc123abc');
    expect(shortLink.platform).toBe('YOUTUBE');
    expect(shortLink.profileIdentifier).toBeNull();
  });
});

describe('classifyDomain marketplaces', () => {
  it('classifies Daraz store links and extracts the shop slug', () => {
    const result = classifyDomain(
      'https://www.daraz.com.bd/shop/brand-store/?spm=a2a0e.home'
    );

    expect(result.category).toBe('MARKETPLACE');
    expect(result.platform).toBe('DARAZ');
    expect(result.platformLabel).toBe('Daraz');
    expect(result.domain).toBe('daraz.com.bd');
    expect(result.profileIdentifier).toBe('brand-store');
    expect(result.isMarketplace).toBe(true);
    expect(result.isSocialOrMarketplace).toBe(true);
    expect(result.isIndependentWebsite).toBe(false);
  });

  it('classifies Daraz product links without a shop slug', () => {
    const result = classifyDomain(
      'https://www.daraz.com.bd/products/widget-123.html'
    );

    expect(result.platform).toBe('DARAZ');
    expect(result.profileIdentifier).toBeNull();
  });

  it('classifies Bikroy shop and member links', () => {
    const shop = classifyDomain('https://bikroy.com/en/shops/Example-Store');
    const member = classifyDomain('https://bikroy.com/en/member/987654');

    expect(shop.category).toBe('MARKETPLACE');
    expect(shop.platform).toBe('BIKROY');
    expect(shop.domain).toBe('bikroy.com');
    expect(shop.profileIdentifier).toBe('example-store');
    expect(member.platform).toBe('BIKROY');
    expect(member.profileIdentifier).toBe('987654');
  });

  it('ignores the port when matching Daraz hosts', () => {
    const result = classifyDomain(
      'https://www.daraz.com.bd:8443/shop/brand-store'
    );

    expect(result.platform).toBe('DARAZ');
    expect(result.domain).toBe('daraz.com.bd');
  });
});

describe('classifyDomain independent websites', () => {
  it('classifies branded .com domains as independent websites', () => {
    const result = classifyDomain(
      'https://www.aarong.com/products?ref=facebook'
    );

    expect(result.category).toBe('INDEPENDENT');
    expect(result.platform).toBeNull();
    expect(result.platformLabel).toBeNull();
    expect(result.hostname).toBe('www.aarong.com');
    expect(result.domain).toBe('aarong.com');
    expect(result.profileIdentifier).toBeNull();
    expect(result.isSocialProfile).toBe(false);
    expect(result.isMarketplace).toBe(false);
    expect(result.isSocialOrMarketplace).toBe(false);
    expect(result.isIndependentWebsite).toBe(true);
  });

  it('keeps branded subdomains while stripping the www prefix', () => {
    expect(normalizeWebsiteDomain('https://shop.brand.com.bd/')).toBe(
      'shop.brand.com.bd'
    );
    expect(normalizeWebsiteDomain('https://www.brand.com/')).toBe('brand.com');
  });

  it('does not match lookalike domains that merely contain a platform name', () => {
    expect(
      classifyDomain('https://facebook.com.evil.example/phish').category
    ).toBe('INDEPENDENT');

    expect(classifyDomain('https://notdaraz.com.bd/').category).toBe(
      'INDEPENDENT'
    );
  });
});

describe('classifyDomain invalid input', () => {
  it.each([
    '',
    '   ',
    'not a url',
    'mailto:sales@brand.com',
    'ftp://example.com/file',
    'javascript:alert(1)',
    'https://localhost:3000/',
    'https://intranet/',
  ])('rejects %j', input => {
    const result = classifyDomain(input);

    expect(result.category).toBe('INVALID');
    expect(result.url).toBeNull();
    expect(result.domain).toBeNull();
    expect(result.isIndependentWebsite).toBe(false);
    expect(result.isSocialOrMarketplace).toBe(false);
  });

  it('treats null and undefined as invalid', () => {
    expect(classifyDomain(null).category).toBe('INVALID');
    expect(classifyDomain(undefined).category).toBe('INVALID');
  });
});

describe('domain classification helpers', () => {
  it('exposes boolean and domain helpers', () => {
    expect(isSocialOrMarketplaceUrl('https://facebook.com/aarongbd')).toBe(
      true
    );
    expect(isSocialOrMarketplaceUrl('https://daraz.com.bd/shop/x')).toBe(true);
    expect(isSocialOrMarketplaceUrl('https://aarong.com')).toBe(false);
    expect(isIndependentWebsiteUrl('https://aarong.com')).toBe(true);
    expect(isIndependentWebsiteUrl('https://youtube.com/@brand')).toBe(false);
    expect(normalizeWebsiteDomain('https://www.aarong.com/')).toBe(
      'aarong.com'
    );
    expect(normalizeWebsiteDomain('bad input')).toBeNull();
  });

  it('supports the classifier service instance API', () => {
    const service = new DomainClassifierService();

    expect(service.classify('https://www.bikroy.com/en/shops/x').platform).toBe(
      'BIKROY'
    );
    expect(service.isSocialOrMarketplace('https://tiktok.com/@brand')).toBe(
      true
    );
    expect(service.isIndependentWebsite('https://brand.com')).toBe(true);
    expect(service.normalizeDomain('https://www.brand.com')).toBe('brand.com');
  });
});
