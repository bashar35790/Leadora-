import type {
  DiscoveryProvider,
  DiscoverySearchInput,
  DiscoverySearchResult,
  DiscoveredBusiness,
} from './discovery.interface.js';

export const GOOGLE_PLACES_PROVIDER_NAME = 'GOOGLE_PLACES';

export const GOOGLE_PLACES_TEXT_SEARCH_URL =
  'https://places.googleapis.com/v1/places:searchText';

export const GOOGLE_PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.websiteUri',
  'places.internationalPhoneNumber',
].join(',');

const MAX_PAGE_SIZE = 20;
const DEFAULT_PAGE_SIZE = 20;
const DEFAULT_LANGUAGE_CODE = 'en';
const DEFAULT_REGION_CODE = 'BD';

const BD_CITY_NAMES = [
  'Dhaka',
  'Chattogram',
  'Sylhet',
  'Rajshahi',
  'Khulna',
  'Barishal',
  'Rangpur',
  'Mymensingh',
  'Cumilla',
  "Cox's Bazar",
  'Narayanganj',
  'Gazipur',
];

export interface GooglePlacesProviderOptions {
  apiKey: string;
  fetchImpl?: typeof fetch;
  languageCode?: string;
  regionCode?: string;
  endpoint?: string;
}

export interface GooglePlacesRequestOptions {
  apiKey: string;
  languageCode?: string;
  regionCode?: string;
  endpoint?: string;
}

export interface GooglePlacesSearchRequestBody {
  textQuery: string;
  languageCode: string;
  regionCode: string;
  pageSize: number;
}

export interface GooglePlacesRequest {
  url: string;
  headers: Record<string, string>;
  body: GooglePlacesSearchRequestBody;
}

interface GooglePlacesPlace {
  id?: string;
  displayName?: {
    text?: string;
    languageCode?: string;
  };
  formattedAddress?: string;
  websiteUri?: string;
  internationalPhoneNumber?: string;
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

export function clampGooglePlacesPageSize(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return DEFAULT_PAGE_SIZE;
  }

  return Math.min(Math.max(Math.trunc(value), 1), MAX_PAGE_SIZE);
}

export function buildGooglePlacesTextQuery(
  input: DiscoverySearchInput
): string {
  const terms = [
    input.category?.trim(),
    ...(input.keywords ?? []).map(keyword => keyword.trim()),
  ].filter((term): term is string => Boolean(term));

  const location = input.location?.trim() ?? '';
  const includesBangladesh = /bangladesh/i.test(location);

  const descriptor = terms.length > 0 ? terms.join(' ') : 'business';
  const where = location
    ? includesBangladesh
      ? location
      : `${location}, Bangladesh`
    : 'Bangladesh';

  return `${descriptor} in ${where}`.replace(/\s+/g, ' ').trim();
}

export function buildGooglePlacesRequest(
  input: DiscoverySearchInput,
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
      textQuery: buildGooglePlacesTextQuery(input),
      languageCode: options.languageCode ?? DEFAULT_LANGUAGE_CODE,
      regionCode: options.regionCode ?? DEFAULT_REGION_CODE,
      pageSize: clampGooglePlacesPageSize(input.limit),
    },
  };
}

function inferCity(
  formattedAddress: string | undefined,
  requestedLocation: string
): string {
  const haystack = (formattedAddress ?? '').toLowerCase();

  for (const city of BD_CITY_NAMES) {
    if (haystack.includes(city.toLowerCase())) {
      return city;
    }
  }

  if (haystack.includes('chittagong')) {
    return 'Chattogram';
  }

  const segments = requestedLocation
    .split(',')
    .map(segment => segment.trim())
    .filter(Boolean);

  const fallback = segments[segments.length - 1] ?? requestedLocation.trim();
  return fallback.toLowerCase() === 'chittagong' ? 'Chattogram' : fallback;
}

function mapPlaceToBusiness(
  place: GooglePlacesPlace,
  input: DiscoverySearchInput
): DiscoveredBusiness {
  const placeId = place.id?.trim() || null;
  const formattedAddress = place.formattedAddress?.trim() || null;
  const websiteUrl = place.websiteUri?.trim() || null;

  return {
    externalId: placeId,
    businessName: place.displayName?.text?.trim() || 'Unknown business',
    category: input.category,
    location: formattedAddress ?? input.location,
    address: formattedAddress,
    city: inferCity(place.formattedAddress, input.location),
    websiteUrl,
    facebookUrl: null,
    phone: place.internationalPhoneNumber?.trim() || null,
    sourceUrl: placeId
      ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}`
      : null,
    metadata: {
      provider: GOOGLE_PLACES_PROVIDER_NAME,
      googlePlaceId: placeId,
      displayNameLanguageCode: place.displayName?.languageCode ?? null,
    },
  };
}

export class GooglePlacesProvider implements DiscoveryProvider {
  readonly name = GOOGLE_PLACES_PROVIDER_NAME;

  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly languageCode: string;
  private readonly regionCode: string;
  private readonly endpoint: string;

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
  }

  async search(input: DiscoverySearchInput): Promise<DiscoverySearchResult> {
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
        `Google Places Text Search request failed with status ${response.status}`,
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

    const businesses = (payload.places ?? []).map(place =>
      mapPlaceToBusiness(place, input)
    );

    return {
      provider: this.name,
      businesses,
      fetchedAt: new Date(),
      metadata: {
        provider: this.name,
        fieldMask: GOOGLE_PLACES_FIELD_MASK,
        requestedLimit: clampGooglePlacesPageSize(input.limit),
      },
    };
  }
}
