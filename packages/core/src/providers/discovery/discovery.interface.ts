export interface DiscoverySearchInput {
  category: string;
  location: string;
  keywords?: string[];
  limit?: number;
}

export interface DiscoveredBusiness {
  /** Source provider for this item (OSM, BRAVE_SEARCH, MOCK_DISCOVERY, ...). */
  provider?: string | null;
  externalId?: string | null;
  osmId?: string | null;
  googlePlaceId?: string | null;
  businessName: string;
  category: string;
  location: string;
  address?: string | null;
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  websiteUrl?: string | null;
  facebookUrl?: string | null;
  phone?: string | null;
  sourceUrl?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface DiscoverySearchResult {
  provider: string;
  businesses: DiscoveredBusiness[];
  fetchedAt: Date;
  metadata?: Record<string, unknown> | null;
}

export interface DiscoveryProvider {
  readonly name: string;
  /**
   * True when the provider consumes `ProviderQuota` internally for every
   * outbound HTTP request. The orchestrator then only checks availability to
   * avoid double counting the same request.
   */
  readonly managesQuota?: boolean;
  search(input: DiscoverySearchInput): Promise<DiscoverySearchResult>;
}
