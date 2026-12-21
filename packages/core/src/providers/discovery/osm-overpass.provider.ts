import {
  OSM_ATTRIBUTION_TEXT,
  OSM_CATEGORY_SHOP_TAGS,
  OSM_SUPPORTED_SHOP_TAGS,
} from '@dokanmela/shared';
import type { ProviderQuota } from '../../services/provider-quota.service.js';
import type {
  DiscoveryProvider,
  DiscoverySearchInput,
  DiscoverySearchResult,
  DiscoveredBusiness,
} from './discovery.interface.js';

export const OSM_OVERPASS_PROVIDER_NAME = 'OSM';

export const OSM_DEFAULT_OVERPASS_URL =
  'https://overpass-api.de/api/interpreter';

export const OSM_ATTRIBUTION = OSM_ATTRIBUTION_TEXT;

/**
 * Small named areas used when the user supplies only a city name. OSM queries
 * are always scoped to an area like "Dhanmondi" or "Mirpur 1" — never to all
 * of Dhaka or another entire city.
 */
export const OSM_CITY_SMALL_AREAS: Readonly<Record<string, readonly string[]>> =
  {
    dhaka: [
      'Dhanmondi',
      'Mirpur 1',
      'Mirpur 10',
      'Uttara',
      'Gulshan',
      'Banani',
      'Mohammadpur',
      'Lalbagh',
      'Bashundhara R/A',
    ],
    chattogram: ['Agrabad', 'GEC', 'Nasirabad', 'Chawkbazar', 'Pahaltali'],
    chittagong: ['Agrabad', 'GEC', 'Nasirabad', 'Chawkbazar', 'Pahartali'],
    sylhet: ['Zindabazar', 'Amberkhana', 'Subid Bazar'],
    rajshahi: ['Shaheb Bazar', 'Uposhohor', 'Boalia'],
    khulna: ['Sonadanga', 'Khalishpur', 'Boyra'],
  };

const LARGE_CITY_NAMES = new Set([
  'dhaka',
  'chattogram',
  'chittagong',
  'sylhet',
  'rajshahi',
  'khulna',
  'barishal',
  'rangpur',
  'mymensingh',
  'bangladesh',
]);

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 1000;
const DEFAULT_MAX_DELAY_MS = 8000;
const DEFAULT_MIN_REQUEST_INTERVAL_MS = 1000;

export interface OsmOverpassProviderOptions {
  endpoint?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  quota?: ProviderQuota | null;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  minRequestIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export class OsmOverpassError extends Error {
  public readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'OsmOverpassError';
    this.status = status;
  }
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: OverpassElement[];
  remark?: string;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function hasText(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function escapeOverpassString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function normalizeAreaName(value: string): string {
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/**
 * Resolves the user's location into one or more small named areas. For
 * "Mirpur 1, Dhaka" the neighborhood before the city is used; when only a
 * large city is supplied we fall back to its small named neighborhoods.
 */
export function resolveOsmSearchAreas(location: string | undefined): string[] {
  const raw = normalizeAreaName(location ?? '');
  if (!raw) {
    return [];
  }

  const segments = raw
    .split(',')
    .map(segment => normalizeAreaName(segment))
    .filter(Boolean);

  const smallSegments = segments.filter(
    segment => !LARGE_CITY_NAMES.has(segment.toLowerCase())
  );

  if (smallSegments.length > 0) {
    return Array.from(new Set(smallSegments));
  }

  const cityKey = segments[0]?.toLowerCase() ?? '';
  const cityAreas = OSM_CITY_SMALL_AREAS[cityKey];
  if (cityAreas && cityAreas.length > 0) {
    return [...cityAreas];
  }

  // An unknown city-only value would create a city-wide query; return nothing
  // rather than risk querying an entire city.
  if (LARGE_CITY_NAMES.has(cityKey)) {
    return [];
  }

  return [segments[0]];
}

/** Resolves OSM shop tag values for the requested category/keywords. */
export function resolveOsmShopTags(input: {
  category?: string;
  keywords?: string[];
}): string[] {
  const terms = [
    ...(input.category ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
    ...(input.keywords ?? []).flatMap(keyword =>
      keyword
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
    ),
  ];

  const matched = new Set<string>();
  for (const term of terms) {
    const direct = OSM_CATEGORY_SHOP_TAGS[term];
    if (direct) {
      for (const tag of direct) {
        matched.add(tag);
      }
      continue;
    }

    for (const [key, tags] of Object.entries(OSM_CATEGORY_SHOP_TAGS)) {
      if (term.includes(key) || key.includes(term)) {
        for (const tag of tags) {
          matched.add(tag);
        }
      }
    }
  }

  if (matched.size > 0) {
    return [...matched];
  }

  return [...OSM_SUPPORTED_SHOP_TAGS];
}

/**
 * Builds a small-area-scoped Overpass QL query. The area is selected by its
 * OSM name and all shop features are restricted to that area.
 */
export function buildOverpassAreaQuery(
  areaName: string,
  shopTags: readonly string[]
): string {
  const area = escapeOverpassString(normalizeAreaName(areaName));
  const tagRegex = (
    shopTags.length > 0 ? shopTags : [...OSM_SUPPORTED_SHOP_TAGS]
  )
    .map(tag => escapeOverpassString(tag))
    .join('|');

  return [
    '[out:json][timeout:25];',
    `area["name"="${area}"]["boundary"="administrative"]->.searchArea;`,
    '(',
    `  nwr["shop"~"^(${tagRegex})$"](area.searchArea);`,
    `  nwr["contact:shop"~"^(${tagRegex})$"](area.searchArea);`,
    ');',
    'out body center tags;',
  ].join('\n');
}

export function buildOverpassQuery(
  input: DiscoverySearchInput,
  areaOverride?: string
): string {
  const areas = areaOverride
    ? [normalizeAreaName(areaOverride)]
    : resolveOsmSearchAreas(input.location);
  if (areas.length === 0) {
    throw new OsmOverpassError(
      'OpenStreetMap searches require a small named area (for example "Mirpur 1" or "Dhanmondi")',
      0
    );
  }

  return buildOverpassAreaQuery(areas[0], resolveOsmShopTags(input));
}

function normalizeFacebookTag(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (/^(?:www\.)?(?:facebook|fb)\.com\//i.test(trimmed)) {
    return `https://${trimmed.replace(/^www\./i, '')}`;
  }

  return `https://facebook.com/${trimmed.replace(/^@+/, '').replace(/^\/+/, '')}`;
}

function firstTag(
  tags: Record<string, string>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = tags[key]?.trim();
    if (value) {
      return value;
    }
  }

  return null;
}

function inferCity(
  tags: Record<string, string>,
  requestedLocation: string
): string {
  const tagCity = firstTag(tags, 'addr:city');
  if (tagCity) {
    return tagCity;
  }

  const segments = requestedLocation
    .split(',')
    .map(segment => segment.trim())
    .filter(Boolean);
  const last = segments[segments.length - 1];
  if (last) {
    return last.toLowerCase() === 'chittagong' ? 'Chattogram' : last;
  }

  return 'Bangladesh';
}

/** Maps an Overpass element to the shared discovery business shape. */
export function mapOverpassElementToBusiness(
  element: OverpassElement,
  input: DiscoverySearchInput,
  areaName: string
): DiscoveredBusiness | null {
  const tags = element.tags ?? {};
  const name = firstTag(tags, 'name', 'name:en', 'operator');
  if (!name || !element.type || element.id === undefined) {
    return null;
  }

  const osmType = element.type.toLowerCase();
  const osmId = `${osmType}/${element.id}`;
  const latitude = element.lat ?? element.center?.lat ?? null;
  const longitude = element.lon ?? element.center?.lon ?? null;
  const phone = firstTag(tags, 'phone', 'contact:phone', 'contact:mobile');
  const website = firstTag(tags, 'website', 'contact:website');
  const facebookRaw = firstTag(tags, 'contact:facebook', 'facebook');
  const facebookUrl = facebookRaw ? normalizeFacebookTag(facebookRaw) : null;
  const composedAddress = [
    firstTag(tags, 'addr:housenumber'),
    firstTag(tags, 'addr:street'),
    firstTag(tags, 'addr:area'),
  ]
    .filter(Boolean)
    .join(', ');
  const streetAddress =
    firstTag(tags, 'addr:full') ??
    (composedAddress || firstTag(tags, 'addr:street'));
  const city = inferCity(tags, input.location);
  const area = firstTag(tags, 'addr:suburb', 'addr:neighbourhood') ?? areaName;
  const sourceUrl = `https://www.openstreetmap.org/${osmType}/${element.id}`;

  const publicTags: Record<string, string> = {};
  for (const [key, value] of Object.entries(tags)) {
    if (
      [
        'name',
        'description',
        'opening_hours',
        'phone',
        'contact:phone',
        'website',
        'contact:website',
        'contact:facebook',
        'addr:full',
        'addr:street',
        'addr:city',
        'addr:suburb',
        'shop',
        'cuisine',
      ].includes(key) &&
      hasText(value)
    ) {
      publicTags[key] = value.trim();
    }
  }

  return {
    provider: OSM_OVERPASS_PROVIDER_NAME,
    externalId: osmId,
    osmId,
    businessName: name,
    category: input.category,
    location: streetAddress ? `${streetAddress}, ${city}` : `${area}, ${city}`,
    address: streetAddress ?? null,
    city,
    latitude,
    longitude,
    websiteUrl: website,
    facebookUrl,
    phone,
    sourceUrl,
    metadata: {
      provider: OSM_OVERPASS_PROVIDER_NAME,
      osmId,
      osmType,
      osmArea: areaName,
      attribution: OSM_ATTRIBUTION_TEXT,
      attributionUrl: 'https://www.openstreetmap.org/copyright',
      shop: tags.shop ?? null,
      tags: publicTags,
    },
  };
}

export class OsmOverpassProvider implements DiscoveryProvider {
  readonly name = OSM_OVERPASS_PROVIDER_NAME;
  readonly managesQuota = true;

  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly quota: ProviderQuota | null;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly minRequestIntervalMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  private lastRequestAt: number | null = null;
  private requestChain: Promise<void> = Promise.resolve();

  constructor(options: OsmOverpassProviderOptions = {}) {
    const env = options.env ?? process.env;
    this.endpoint =
      options.endpoint?.trim() ||
      env.OSM_OVERPASS_URL?.trim() ||
      OSM_DEFAULT_OVERPASS_URL;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.quota = options.quota ?? null;
    this.timeoutMs = Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1);
    this.maxRetries = Math.max(options.maxRetries ?? DEFAULT_MAX_RETRIES, 0);
    this.baseDelayMs = Math.max(
      options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS,
      0
    );
    this.maxDelayMs = Math.max(
      options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
      this.baseDelayMs
    );
    this.minRequestIntervalMs = Math.max(
      options.minRequestIntervalMs ?? DEFAULT_MIN_REQUEST_INTERVAL_MS,
      0
    );
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
  }

  async search(input: DiscoverySearchInput): Promise<DiscoverySearchResult> {
    const areas = resolveOsmSearchAreas(input.location);
    const shopTags = resolveOsmShopTags(input);
    const limit = Math.max(1, Math.min(Math.trunc(input.limit ?? 50), 200));
    const businesses: DiscoveredBusiness[] = [];
    const seen = new Set<string>();
    let quotaSkipped = false;

    const queries =
      areas.length > 0
        ? areas.map(area => ({
            area,
            query: buildOverpassAreaQuery(area, shopTags),
          }))
        : [];

    if (queries.length === 0) {
      return {
        provider: this.name,
        businesses: [],
        fetchedAt: new Date(),
        metadata: {
          provider: this.name,
          skipped: true,
          skippedReason: 'AREA_REQUIRED',
          message:
            'Choose a small named area such as Mirpur 1, Mirpur 10, or Dhanmondi',
        },
      };
    }

    for (const { area, query } of queries) {
      if (businesses.length >= limit) {
        break;
      }

      const payload = await this.executeQuery(query);

      if (payload.skipped) {
        quotaSkipped = true;
        break;
      }

      for (const element of payload.response.elements ?? []) {
        const mapped = mapOverpassElementToBusiness(element, input, area);
        if (!mapped || !mapped.osmId || seen.has(mapped.osmId)) {
          continue;
        }

        seen.add(mapped.osmId);
        businesses.push(mapped);

        if (businesses.length >= limit) {
          break;
        }
      }
    }

    return {
      provider: this.name,
      businesses,
      fetchedAt: new Date(),
      metadata: {
        provider: this.name,
        attribution: OSM_ATTRIBUTION_TEXT,
        attributionUrl: 'https://www.openstreetmap.org/copyright',
        requestedAreas: areas,
        shopTags,
        quotaSkipped,
        skipped: quotaSkipped,
        skippedReason: quotaSkipped ? 'QUOTA_EXHAUSTED' : null,
        requestedLimit: limit,
      },
    };
  }

  private async executeQuery(
    query: string
  ): Promise<
    { response: OverpassResponse; skipped?: false } | { skipped: true }
  > {
    let attempt = 0;

    for (;;) {
      const quotaResult = this.quota
        ? await this.quota.consume(OSM_OVERPASS_PROVIDER_NAME)
        : null;

      if (quotaResult && !quotaResult.allowed) {
        return { skipped: true };
      }

      await this.applyRateLimit();

      let response: Response;
      try {
        response = await this.fetchWithTimeout(query);
      } catch (error) {
        if (attempt >= this.maxRetries) {
          throw new OsmOverpassError(
            `OpenStreetMap Overpass request failed: ${
              error instanceof Error ? error.message : String(error)
            }`,
            0
          );
        }

        await this.sleep(this.backoffDelay(attempt));
        attempt += 1;
        continue;
      }

      if (response.ok) {
        try {
          return {
            response: (await response.json()) as OverpassResponse,
            skipped: false,
          };
        } catch {
          throw new OsmOverpassError(
            'OpenStreetMap Overpass returned an invalid JSON response',
            response.status
          );
        }
      }

      await response.text().catch(() => '');

      if (
        !(response.status === 429 || response.status >= 500) ||
        attempt >= this.maxRetries
      ) {
        throw new OsmOverpassError(
          `OpenStreetMap Overpass request failed with status ${response.status}`,
          response.status
        );
      }

      await this.sleep(this.backoffDelay(attempt));
      attempt += 1;
    }
  }

  private async fetchWithTimeout(query: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      return await this.fetchImpl(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': 'DokanMela-LeadFinder/1.0 (OSM Overpass)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private backoffDelay(attempt: number): number {
    return Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** attempt);
  }

  private async applyRateLimit(): Promise<void> {
    const run = this.requestChain.then(async () => {
      if (this.lastRequestAt !== null) {
        const waitMs =
          this.lastRequestAt + this.minRequestIntervalMs - this.now();
        if (waitMs > 0) {
          await this.sleep(waitMs);
        }
      }
      this.lastRequestAt = this.now();
    });

    this.requestChain = run.catch(() => {});
    await run;
  }
}

export { OSM_ATTRIBUTION_TEXT };
