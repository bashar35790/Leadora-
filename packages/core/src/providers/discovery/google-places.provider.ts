import type { ProviderQuota } from '../../services/provider-quota.service.js';
import type {
  DiscoveryProvider,
  DiscoverySearchInput,
  DiscoverySearchResult,
} from './discovery.interface.js';

export const GOOGLE_PLACES_PROVIDER_NAME = 'GOOGLE_PLACES';

export const GOOGLE_PLACES_TEXT_SEARCH_URL =
  'https://places.googleapis.com/v1/places:searchText';

/**
 * Verify mode only requests the permanent Place ID and the website decision.
 * Google Places names, phones, addresses, and other fields are never requested
 * or persisted as long-term lead fields.
 */
export const GOOGLE_PLACES_FIELD_MASK = ['places.id', 'places.websiteUri'].join(
  ','
);

const DEFAULT_LANGUAGE_CODE = 'en';
const DEFAULT_REGION_CODE = 'BD';

export interface GooglePlacesProviderOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  languageCode?: string;
  regionCode?: string;
  endpoint?: string;
  quota?: ProviderQuota | null;
}

export interface GooglePlacesRequestOptions {
  apiKey: string;
  languageCode?: string;
  regionCode?: string;
  endpoint?: string;
}

export interface GooglePlacesVerifyOptions {
  /**
   * Set by callers (e.g. `DiscoveryOrchestrator`) that already consumed the
   * Places quota through the shared `ProviderQuota` instance, preventing a
   * double count for the same verification call.
   */
  skipQuotaCheck?: boolean;
}

export interface GooglePlacesVerifyInput {
  businessName: string;
  area: string;
  location?: string | null;
}

export interface GooglePlacesVerifyResult {
  provider: typeof GOOGLE_PLACES_PROVIDER_NAME;
  placeId: string | null;
  /** True when Google reports an independent website URI for the place. */
  hasWebsite: boolean;
  /** Short-lived decision hint; never persisted as a long-term Lead field. */
  websiteUri: string | null;
  skipped: boolean;
  skippedReason: 'QUOTA_EXHAUSTED' | null;
  fetchedAt: Date;
}

export interface GooglePlacesSearchRequestBody {
  textQuery: string;
  languageCode: string;
  regionCode: string;
}

export interface GooglePlacesRequest {
  url: string;
  headers: Record<string, string>;
  body: GooglePlacesSearchRequestBody;
}

interface GooglePlacesPlace {
  id?: string;
  websiteUri?: string;
}

interface GooglePlacesSearchResponse {
  places?: GooglePlacesPlace[];
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

export class GooglePlacesError extends Error {
  public readonly status: number;
  public readonly details?: string;

  constructor(message: string, status: number, details?: string) {
    super(message);
    this.name = 'GooglePlacesError';
    this.status = status;
    this.details = details;
  }
}

/** Builds a name + area verification query (never a broad category search). */
export function buildGooglePlacesVerifyQuery(
  input: GooglePlacesVerifyInput
): string {
  const name = input.businessName?.trim();
  if (!name) {
    throw new Error(
      'A business name is required for Google Places verify mode'
    );
  }

  const area = (input.area ?? input.location ?? '').trim();
  if (!area) {
    throw new Error('A small area is required for Google Places verify mode');
  }

  const where = /bangladesh/i.test(area) ? area : `${area}, Bangladesh`;
  return `${name} in ${where}`.replace(/\s+/g, ' ').trim();
}

/** @deprecated Use {@link buildGooglePlacesVerifyQuery} in verify mode. */
export function buildGooglePlacesTextQuery(
  input: DiscoverySearchInput
): string {
  return buildGooglePlacesVerifyQuery({
    businessName:
      [input.category, ...(input.keywords ?? [])].filter(Boolean).join(' ') ||
      'business',
    area: input.location,
  });
}

export function buildGooglePlacesRequest(
  input: GooglePlacesVerifyInput,
  options: GooglePlacesRequestOptions
): GooglePlacesRequest {
  return {
    url: options.endpoint ?? GOOGLE_PLACES_TEXT_SEARCH_URL,
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': options.apiKey,
      'X-Goog-FieldMask': GOOGLE_PLACES_FIELD_MASK,
    },
    body: {
      textQuery: buildGooglePlacesVerifyQuery(input),
      languageCode: options.languageCode ?? DEFAULT_LANGUAGE_CODE,
      regionCode: options.regionCode ?? DEFAULT_REGION_CODE,
    },
  };
}

/**
 * Google Places (New) client used strictly in verify mode.
 *
 * Broad category discovery is intentionally unsupported: `search()` returns a
 * skipped empty result so callers cannot accidentally persist Places name,
 * phone, or address fields. The orchestrator calls `verify()` for leads found
 * by OSM/Brave/mock sources.
 */
export class GooglePlacesProvider implements DiscoveryProvider {
  readonly name = GOOGLE_PLACES_PROVIDER_NAME;

  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly languageCode: string;
  private readonly regionCode: string;
  private readonly endpoint: string;
  private readonly quota: ProviderQuota | null;

  constructor(options: GooglePlacesProviderOptions) {
    const apiKey = options.apiKey?.trim();

    if (!apiKey) {
      throw new Error('Google Places API key is required');
    }

    this.apiKey = apiKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.languageCode = options.languageCode ?? DEFAULT_LANGUAGE_CODE;
    this.regionCode = options.regionCode ?? DEFAULT_REGION_CODE;
    this.endpoint = options.endpoint ?? GOOGLE_PLACES_TEXT_SEARCH_URL;
    this.quota = options.quota ?? null;
  }

  async search(_input: DiscoverySearchInput): Promise<DiscoverySearchResult> {
    return {
      provider: this.name,
      businesses: [],
      fetchedAt: new Date(),
      metadata: {
        provider: this.name,
        mode: 'VERIFY_ONLY',
        skipped: true,
        skippedReason: 'VERIFY_MODE_ONLY',
      },
    };
  }

  async verify(
    input: GooglePlacesVerifyInput,
    options: GooglePlacesVerifyOptions = {}
  ): Promise<GooglePlacesVerifyResult> {
    if (this.quota && !options.skipQuotaCheck) {
      const quotaResult = await this.quota.consume(GOOGLE_PLACES_PROVIDER_NAME);
      if (!quotaResult.allowed) {
        return {
          provider: this.name,
          placeId: null,
          hasWebsite: false,
          websiteUri: null,
          skipped: true,
          skippedReason: 'QUOTA_EXHAUSTED',
          fetchedAt: new Date(),
        };
      }
    }

    const request = buildGooglePlacesRequest(input, {
      apiKey: this.apiKey,
      languageCode: this.languageCode,
      regionCode: this.regionCode,
      endpoint: this.endpoint,
    });

    const response = await this.fetchImpl(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      throw new GooglePlacesError(
        `Google Places verify request failed with status ${response.status}`,
        response.status,
        details
      );
    }

    const payload = (await response.json()) as GooglePlacesSearchResponse;

    if (payload.error) {
      throw new GooglePlacesError(
        payload.error.message ?? 'Google Places returned an error response',
        payload.error.code ?? 502,
        payload.error.status
      );
    }

    const place = payload.places?.[0];
    const placeId = place?.id?.trim() || null;
    const websiteUri = place?.websiteUri?.trim() || null;

    return {
      provider: this.name,
      placeId,
      hasWebsite: Boolean(websiteUri),
      websiteUri,
      skipped: false,
      skippedReason: null,
      fetchedAt: new Date(),
    };
  }
}
