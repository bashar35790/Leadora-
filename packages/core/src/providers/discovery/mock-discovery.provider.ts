import type {
  DiscoveryProvider,
  DiscoverySearchInput,
  DiscoverySearchResult,
  DiscoveredBusiness,
} from './discovery.interface.js';
import {
  MOCK_DISCOVERY_SEEDS,
  type MockDiscoverySeed,
} from './mock-data.js';

export const MOCK_DISCOVERY_PROVIDER_NAME = 'MOCK_DISCOVERY';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 200;

function normalizeText(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLocation(value: string | null | undefined): string {
  return normalizeText(value).replace(/\bchittagong\b/g, 'chattogram');
}

function matchesCategory(seed: MockDiscoverySeed, category: string): boolean {
  if (!category) {
    return true;
  }

  const seedCategory = normalizeText(seed.category);
  return seedCategory === category || seedCategory.includes(category);
}

function matchesLocation(seed: MockDiscoverySeed, location: string): boolean {
  if (!location) {
    return true;
  }

  const haystack = normalizeLocation(
    [seed.city, seed.area, seed.address].join(' ')
  );

  return haystack.includes(location);
}

function keywordScore(seed: MockDiscoverySeed, keywords: string[]): number {
  if (keywords.length === 0) {
    return 0;
  }

  const haystack = normalizeText(
    [seed.businessName, seed.category, ...seed.keywords].join(' ')
  );

  let score = 0;
  for (const keyword of keywords) {
    if (keyword && haystack.includes(keyword)) {
      score += 1;
    }
  }

  return score;
}

function toDiscoveredBusiness(seed: MockDiscoverySeed): DiscoveredBusiness {
  return {
    externalId: seed.externalId,
    businessName: seed.businessName,
    category: seed.category,
    location: `${seed.area}, ${seed.city}`,
    address: seed.address,
    city: seed.city,
    websiteUrl: seed.websiteUrl,
    facebookUrl: seed.facebookUrl,
    phone: seed.phone,
    sourceUrl: seed.facebookUrl ?? seed.websiteUrl ?? null,
    metadata: {
      mock: true,
      area: seed.area,
      keywords: seed.keywords,
      hasActiveFacebook: Boolean(seed.facebookUrl),
      hasWebsiteCandidate: Boolean(seed.websiteUrl),
    },
  };
}

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_LIMIT;
  }

  const truncated = Math.trunc(value);
  return Math.min(Math.max(truncated, 1), MAX_LIMIT);
}

export class MockDiscoveryProvider implements DiscoveryProvider {
  readonly name = MOCK_DISCOVERY_PROVIDER_NAME;

  constructor(
    private readonly seeds: readonly MockDiscoverySeed[] = MOCK_DISCOVERY_SEEDS
  ) {}

  async search(input: DiscoverySearchInput): Promise<DiscoverySearchResult> {
    const category = normalizeText(input.category);
    const location = normalizeLocation(input.location);
    const keywords = Array.from(
      new Set(
        (input.keywords ?? [])
          .map(keyword => normalizeText(keyword))
          .filter(Boolean)
      )
    );
    const limit = clampLimit(input.limit);

    const businesses = this.seeds
      .filter(seed => matchesCategory(seed, category))
      .filter(seed => matchesLocation(seed, location))
      .map(seed => ({ seed, score: keywordScore(seed, keywords) }))
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.seed.businessName.localeCompare(b.seed.businessName)
      )
      .slice(0, limit)
      .map(({ seed }) => toDiscoveredBusiness(seed));

    return {
      provider: this.name,
      businesses,
      fetchedAt: new Date(),
      metadata: {
        mock: true,
        requested: {
          category: input.category,
          location: input.location,
          keywords,
          limit,
        },
      },
    };
  }
}
