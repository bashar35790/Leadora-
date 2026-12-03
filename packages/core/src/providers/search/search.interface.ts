export interface WebSearchInput {
  query: string;
  count?: number;
  country?: string;
  language?: string;
}

export interface WebSearchCandidateLink {
  url: string;
  domain: string;
  isFacebook: boolean;
}

export interface WebSearchResultItem {
  title: string;
  url: string;
  description?: string | null;
  snippet?: string | null;
  domain?: string | null;
  isFacebook?: boolean;
  candidates?: WebSearchCandidateLink[];
}

export interface WebSearchResult {
  provider: string;
  query: string;
  results: WebSearchResultItem[];
  fetchedAt: Date;
  metadata?: Record<string, unknown> | null;
}

export interface WebSearchProvider {
  readonly name: string;
  search(input: WebSearchInput): Promise<WebSearchResult>;
}
