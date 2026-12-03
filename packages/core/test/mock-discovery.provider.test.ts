import { describe, expect, it } from 'vitest';
import { BD_PHONE_REGEX } from '@dokanmela/shared';
import { MockDiscoveryProvider } from '../src/providers/discovery/mock-discovery.provider.js';
import { MOCK_DISCOVERY_SEEDS } from '../src/providers/discovery/mock-data.js';

describe('MockDiscoveryProvider', () => {
  const provider = new MockDiscoveryProvider();

  it('returns realistic Bangladeshi clothing businesses in Dhaka', async () => {
    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
      limit: 50,
    });

    expect(result.provider).toBe('MOCK_DISCOVERY');
    expect(result.businesses.length).toBeGreaterThan(0);

    for (const business of result.businesses) {
      expect(business.category).toBe('Clothing');
      expect(business.city).toBe('Dhaka');
      expect(business.address).toBeTruthy();
      expect(business.facebookUrl).toMatch(/^https:\/\/facebook\.com\//);
      expect(business.phone).toBeTruthy();
      expect(business.phone).toMatch(BD_PHONE_REGEX);
      expect(business.metadata?.mock).toBe(true);
    }
  });

  it('filters shoes in Chattogram by category and location', async () => {
    const result = await provider.search({
      category: 'Shoes',
      location: 'Chattogram',
      limit: 50,
    });

    expect(result.businesses.length).toBeGreaterThan(0);
    for (const business of result.businesses) {
      expect(business.category).toBe('Shoes');
      expect(business.city).toBe('Chattogram');
    }
  });

  it('treats the Chittagong spelling as an alias for Chattogram', async () => {
    const result = await provider.search({
      category: 'Shoes',
      location: 'Chittagong',
    });

    expect(result.businesses.length).toBeGreaterThan(0);
    for (const business of result.businesses) {
      expect(business.city).toBe('Chattogram');
    }
  });

  it('respects the requested lead limit', async () => {
    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
      limit: 2,
    });

    expect(result.businesses).toHaveLength(2);
  });

  it('ranks businesses matching custom keywords first', async () => {
    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
      keywords: ['sharee'],
    });

    expect(result.businesses[0]?.businessName).toBe('Sharee Ghor');
  });

  it('returns no businesses for an unsupported category', async () => {
    const result = await provider.search({
      category: 'Electronics',
      location: 'Dhaka',
    });

    expect(result.businesses).toHaveLength(0);
  });

  it('contains authentic datasets across categories and cities', () => {
    const categories = new Set(MOCK_DISCOVERY_SEEDS.map(s => s.category));
    const cities = new Set(MOCK_DISCOVERY_SEEDS.map(s => s.city));

    expect(categories).toEqual(new Set(['Clothing', 'Cosmetics', 'Shoes']));
    expect(cities).toEqual(new Set(['Dhaka', 'Chattogram']));
  });

  it('uses unique external ids and valid Bangladeshi phone numbers', () => {
    const ids = new Set<string>();
    const phones = new Set<string>();

    for (const seed of MOCK_DISCOVERY_SEEDS) {
      expect(ids.has(seed.externalId)).toBe(false);
      ids.add(seed.externalId);

      expect(seed.phone).toBeTruthy();
      expect(seed.phone).toMatch(BD_PHONE_REGEX);
      expect(phones.has(seed.phone as string)).toBe(false);
      phones.add(seed.phone as string);

      expect(seed.facebookUrl).toMatch(/^https:\/\/facebook\.com\//);
      expect(seed.keywords.length).toBeGreaterThan(0);
    }
  });

  it('includes website candidates for some businesses', async () => {
    const result = await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
      limit: 50,
    });

    expect(result.businesses.some(business => business.websiteUrl)).toBe(true);
    expect(result.businesses.some(business => !business.websiteUrl)).toBe(true);
  });
});
