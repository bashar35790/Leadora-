export interface DiscoverySearchInput {
  category: string;
  location: string;
  keywords?: string[];
  limit?: number;
}

export interface DiscoveredBusiness {
  externalId?: string | null;
  businessName: string;
  category: string;
  location: string;
  address?: string | null;
  city?: string | null;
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
  search(input: DiscoverySearchInput): Promise<DiscoverySearchResult>;
}
