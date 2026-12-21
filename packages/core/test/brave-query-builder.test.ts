import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEARCH_COUNTRY,
  DEFAULT_SEARCH_SITE,
  buildBraveSearchQueries,
  buildBraveSearchQuery,
} from '../src/providers/search/brave-query-builder.js';

describe('buildBraveSearchQuery', () => {
  it('builds the default Facebook expression', () => {
    expect(
      buildBraveSearchQuery({ category: 'Clothing', location: 'Dhaka' })
    ).toBe(
      `site:${DEFAULT_SEARCH_SITE} "Clothing" "Dhaka" ${DEFAULT_SEARCH_COUNTRY}`
    );
  });

  it.each([
    ['Cosmetics', 'Chattogram'],
    ['Shoes', 'Sylhet'],
    ['Accessories', 'Khulna'],
    ['Home Decor', "Cox's Bazar"],
  ])('targets %s businesses in %s', (category, location) => {
    expect(buildBraveSearchQuery({ category, location })).toBe(
      `site:${DEFAULT_SEARCH_SITE} "${category}" "${location}" ${DEFAULT_SEARCH_COUNTRY}`
    );
  });

  it('adds deduplicated keywords between the category and location', () => {
    expect(
      buildBraveSearchQuery({
        category: 'Clothing',
        location: 'Dhaka',
        keywords: ['panjabi', '  Panjabi  ', 'saree'],
      })
    ).toBe('site:facebook.com "Clothing" "panjabi" "saree" "Dhaka" Bangladesh');
  });

  it('normalizes a configured site URL', () => {
    expect(
      buildBraveSearchQuery({
        category: 'Clothing',
        location: 'Dhaka',
        site: 'https://www.facebook.com/',
      })
    ).toBe('site:facebook.com "Clothing" "Dhaka" Bangladesh');
  });

  it('omits the site restriction when site is null', () => {
    expect(
      buildBraveSearchQuery({
        category: 'Clothing',
        location: 'Dhaka',
        site: null,
      })
    ).toBe('"Clothing" "Dhaka" Bangladesh');
  });

  it('omits the country when country is null', () => {
    expect(
      buildBraveSearchQuery({
        category: 'Clothing',
        location: 'Dhaka',
        country: null,
      })
    ).toBe('site:facebook.com "Clothing" "Dhaka"');
  });

  it('supports unquoted terms when exact matching is disabled', () => {
    expect(
      buildBraveSearchQuery({
        category: 'Clothing',
        location: 'Dhaka',
        exactMatch: false,
      })
    ).toBe('site:facebook.com Clothing Dhaka Bangladesh');
  });

  it('strips quotes and collapses whitespace in user input', () => {
    expect(
      buildBraveSearchQuery({
        category: '  Clothing   "export"  ',
        location: '  Dhaka   ',
      })
    ).toBe('site:facebook.com "Clothing export" "Dhaka" Bangladesh');
  });

  it('throws when the category is empty', () => {
    expect(() =>
      buildBraveSearchQuery({ category: '   ', location: 'Dhaka' })
    ).toThrow(/category is required/i);
  });

  it('throws when the location is empty', () => {
    expect(() =>
      buildBraveSearchQuery({ category: 'Clothing', location: '' })
    ).toThrow(/location is required/i);
  });
});

describe('buildBraveSearchQueries', () => {
  it('returns a Facebook query and a website query', () => {
    const plan = buildBraveSearchQueries({
      category: 'Clothing',
      location: 'Dhaka',
    });

    expect(plan.facebook).toBe(
      'site:facebook.com "Clothing" "Dhaka" Bangladesh'
    );
    expect(plan.website).toBe('"Clothing" "Dhaka" Bangladesh');
  });
});
