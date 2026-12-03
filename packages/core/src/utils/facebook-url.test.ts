import { describe, expect, it } from 'vitest';
import {
  FACEBOOK_CANONICAL_ORIGIN,
  canonicalizeFacebookUrl,
  extractFacebookPageIdentifier,
  isFacebookHost,
} from './facebook-url.js';

describe('canonicalizeFacebookUrl', () => {
  it.each([
    ['https://www.facebook.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['https://facebook.com/aarongbd/', 'https://facebook.com/aarongbd'],
    ['https://m.facebook.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['https://web.facebook.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['https://touch.facebook.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['https://mbasic.facebook.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['https://fb.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['https://fb.me/aarongbd', 'https://facebook.com/aarongbd'],
    ['fb.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['m.facebook.com/aarongbd', 'https://facebook.com/aarongbd'],
    ['//facebook.com/aarongbd', 'https://facebook.com/aarongbd'],
  ])('canonicalizes %s', (input, expected) => {
    expect(canonicalizeFacebookUrl(input)).toBe(expected);
  });

  it('strips tracking parameters, fragments, and trailing subpaths', () => {
    expect(
      canonicalizeFacebookUrl(
        'https://www.facebook.com/AarongBD/?ref=bookmarks#reviews'
      )
    ).toBe('https://facebook.com/aarongbd');

    expect(
      canonicalizeFacebookUrl(
        'https://m.facebook.com/aarongbd/posts/12345?ref=share&__tn__=H-R'
      )
    ).toBe('https://facebook.com/aarongbd');
  });

  it('lowercases usernames for a stable canonical identity', () => {
    expect(canonicalizeFacebookUrl('https://facebook.com/AarongBD')).toBe(
      'https://facebook.com/aarongbd'
    );
  });

  it('extracts numeric page IDs from legacy page URLs', () => {
    expect(
      canonicalizeFacebookUrl(
        'https://www.facebook.com/pages/Aarong/123456789012345?ref=page_internal'
      )
    ).toBe('https://facebook.com/123456789012345');

    expect(
      canonicalizeFacebookUrl(
        'https://facebook.com/pages/123456789012345/'
      )
    ).toBe('https://facebook.com/123456789012345');

    expect(
      canonicalizeFacebookUrl(
        'https://facebook.com/people/Aarong/123456789012345'
      )
    ).toBe('https://facebook.com/123456789012345');
  });

  it('extracts slugs from /pg/ and /pages/ prefixed URLs', () => {
    expect(
      canonicalizeFacebookUrl('https://facebook.com/pg/aarongbd/posts/')
    ).toBe('https://facebook.com/aarongbd');

    expect(
      canonicalizeFacebookUrl('https://facebook.com/pages/aarongbd')
    ).toBe('https://facebook.com/aarongbd');
  });

  it('normalizes legacy profile.php?id= URLs into canonical IDs', () => {
    expect(
      canonicalizeFacebookUrl(
        'https://www.facebook.com/profile.php?id=100012345678&ref=profile'
      )
    ).toBe('https://facebook.com/100012345678');
  });

  it('is idempotent', () => {
    const once = canonicalizeFacebookUrl(
      'https://m.facebook.com/AarongBD?ref=bookmarks'
    );

    expect(once).toBe('https://facebook.com/aarongbd');
    expect(canonicalizeFacebookUrl(once)).toBe(once);
  });

  it.each([
    null,
    undefined,
    '',
    '   ',
    'https://example.com/aarongbd',
    'https://l.facebook.com/l.php?u=https%3A%2F%2Ffacebook.com%2Faarongbd',
    'https://facebook.com/',
    'https://facebook.com/?ref=bookmarks',
    'https://facebook.com/sharer/sharer.php?u=https%3A%2F%2Fexample.com',
    'https://facebook.com/login.php',
    'https://facebook.com/groups/123456789',
    'https://facebook.com/watch/?v=123',
    'https://facebook.com/photo.php?fbid=123',
    'not a url',
  ])('returns null for non-page input %s', input => {
    expect(canonicalizeFacebookUrl(input)).toBeNull();
  });
});

describe('extractFacebookPageIdentifier', () => {
  it('returns the slug or ID without the canonical origin', () => {
    expect(
      extractFacebookPageIdentifier('https://mbasic.facebook.com/AarongBD')
    ).toBe('aarongbd');
    expect(
      extractFacebookPageIdentifier('facebook.com/profile.php?id=123456789')
    ).toBe('123456789');
  });

  it('uses the canonical origin constant', () => {
    expect(FACEBOOK_CANONICAL_ORIGIN).toBe('https://facebook.com');
    expect(
      canonicalizeFacebookUrl('facebook.com/aarongbd')?.startsWith(
        FACEBOOK_CANONICAL_ORIGIN
      )
    ).toBe(true);
  });
});

describe('isFacebookHost', () => {
  it('recognizes Facebook and short-link hosts', () => {
    expect(isFacebookHost('facebook.com')).toBe(true);
    expect(isFacebookHost('www.facebook.com')).toBe(true);
    expect(isFacebookHost('M.FACEBOOK.COM')).toBe(true);
    expect(isFacebookHost('fb.com')).toBe(true);
    expect(isFacebookHost('fb.me')).toBe(true);
  });

  it('rejects unrelated and link-shim hosts', () => {
    expect(isFacebookHost('example.com')).toBe(false);
    expect(isFacebookHost('l.facebook.com')).toBe(false);
    expect(isFacebookHost(null)).toBe(false);
  });
});
