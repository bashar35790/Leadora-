import { OSM_ATTRIBUTION_TEXT } from '@dokanmela/shared';
import type {
  DiscoveryProvider,
  DiscoverySearchInput,
  DiscoverySearchResult,
  DiscoveredBusiness,
} from './discovery.interface.js';
import type {
  GooglePlacesVerifyInput,
  GooglePlacesVerifyResult,
} from './google-places.provider.js';
import { MOCK_DISCOVERY_SEEDS, type MockDiscoverySeed } from './mock-data.js';

export const MOCK_DISCOVERY_PROVIDER_NAME = 'MOCK_DISCOVERY';

const CITY_CENTERS: Record<string, { latitude: number; longitude: number }> = {
  Dhaka: { latitude: 23.8103, longitude: 90.4125 },
  Chattogram: { latitude: 22.3569, longitude: 91.7832 },
};

function stableNumber(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/** Synthesizes stable OSM-style identifiers and coordinates for mock seeds. */
export function mockOsmIdFor(seed: MockDiscoverySeed): string {
  return `node/${700000 + (stableNumber(seed.externalId) % 100000)}`;
}

export function mockCoordinatesFor(seed: MockDiscoverySeed): {
  latitude: number;
  longitude: number;
} {
  const center = CITY_CENTERS[seed.city] ?? CITY_CENTERS.Dhaka;
  const offset =
    (stableNumber(`${seed.externalId}:${seed.area}`) % 2000) / 100000;
  return {
    latitude: Number((center.latitude + offset).toFixed(6)),
    longitude: Number((center.longitude + offset).toFixed(6)),
  };
}

export function mockPlaceIdFor(seed: MockDiscoverySeed): string {
  return `ChIJMOCK${stableNumber(seed.externalId)
    .toString(36)
    .padStart(8, '0')}`;
}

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

function toDiscoveredBusiness(
  seed: MockDiscoverySeed,
  index: number
): DiscoveredBusiness {
  const osmId = mockOsmIdFor(seed);
  const { latitude, longitude } = mockCoordinatesFor(seed);

  return {
    provider: 'OSM',
    externalId: seed.externalId,
    osmId,
    googlePlaceId: mockPlaceIdFor(seed),
    businessName: seed.businessName,
    category: seed.category,
    location: `${seed.area}, ${seed.city}`,
    address: seed.address,
    city: seed.city,
    latitude,
    longitude,
    websiteUrl: seed.websiteUrl,
    facebookUrl: seed.facebookUrl,
    phone: seed.phone,
    sourceUrl: `https://www.openstreetmap.org/node/${osmId.replace(
      /^node\//,
      ''
    )}`,
    metadata: {
      mock: true,
      provider: 'OSM',
      osmId,
      osmType: 'node',
      osmArea: seed.area,
      attribution: OSM_ATTRIBUTION_TEXT,
      attributionUrl: 'https://www.openstreetmap.org/copyright',
      area: seed.area,
      keywords: seed.keywords,
      hasActiveFacebook: Boolean(seed.facebookUrl),
      hasWebsiteCandidate: Boolean(seed.websiteUrl),
      placesStyle:
        index % 3 === 0
          ? {
              googlePlaceId: mockPlaceIdFor(seed),
              websiteUri: seed.websiteUrl,
              hasWebsite: Boolean(seed.websiteUrl),
            }
          : null,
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
      .map(({ seed }, index) => toDiscoveredBusiness(seed, index));

    return {
      provider: this.name,
      businesses,
      fetchedAt: new Date(),
      metadata: {
        mock: true,
        provider: this.name,
        shapes: ['OSM', 'GOOGLE_PLACES_VERIFY'],
        attribution: OSM_ATTRIBUTION_TEXT,
        requested: {
          category: input.category,
          location: input.location,
          keywords,
          limit,
        },
      },
    };
  }

  /**
   * Offline Google Places verify-mode outcome for mock leads. Returns only the
   * permanent Place ID and a website decision (`websiteUri`), matching the
   * minimal field mask of the live provider.
   */
  async verifyPlaces(
    input: GooglePlacesVerifyInput
  ): Promise<GooglePlacesVerifyResult> {
    const name = normalizeText(input.businessName);
    const area = normalizeLocation(input.area ?? input.location ?? '');
    const seed =
      this.seeds.find(
        candidate => normalizeText(candidate.businessName) === name
      ) ??
      this.seeds.find(candidate => {
        const haystack = normalizeLocation(candidate.address);
        const seedName = normalizeText(candidate.businessName);
        return (
          area.length > 0 &&
          haystack.includes(area) &&
          name.length > 0 &&
          (seedName.includes(name) || name.includes(seedName))
        );
      });

    if (!seed) {
      return {
        provider: 'GOOGLE_PLACES',
        placeId: null,
        hasWebsite: false,
        websiteUri: null,
        skipped: false,
        skippedReason: null,
        fetchedAt: new Date(),
      };
    }

    const websiteUri = seed.websiteUrl;
    return {
      provider: 'GOOGLE_PLACES',
      placeId: mockPlaceIdFor(seed),
      hasWebsite: Boolean(websiteUri),
      websiteUri,
      skipped: false,
      skippedReason: null,
      fetchedAt: new Date(),
    };
  }
}
