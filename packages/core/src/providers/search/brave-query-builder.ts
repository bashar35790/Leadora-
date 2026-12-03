export const DEFAULT_SEARCH_SITE = 'facebook.com';
export const DEFAULT_SEARCH_COUNTRY = 'Bangladesh';

export interface BraveQueryInput {
  category: string;
  location: string;
  keywords?: string[];
  site?: string | null;
  country?: string | null;
  exactMatch?: boolean;
}

export interface BraveQueryPlan {
  facebook: string;
  website: string;
}

function sanitizeTerm(value: string): string {
  return value
    .replace(/"/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function requireTerm(value: string, label: string): string {
  const cleaned = sanitizeTerm(value ?? '');
  if (!cleaned) {
    throw new Error(`${label} is required to build a Brave search query`);
  }
  return cleaned;
}

function normalizeSite(site: string): string {
  return site
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/.*$/, '');
}

function formatTerm(term: string, exactMatch: boolean): string {
  return exactMatch ? `"${term}"` : term;
}

function collectKeywords(keywords: string[] | undefined): string[] {
  const seen = new Set<string>();
  const collected: string[] = [];

  for (const keyword of keywords ?? []) {
    const cleaned = sanitizeTerm(keyword);
    const key = cleaned.toLowerCase();

    if (cleaned && !seen.has(key)) {
      seen.add(key);
      collected.push(cleaned);
    }
  }

  return collected;
}

export function buildBraveSearchQuery(input: BraveQueryInput): string {
  const category = requireTerm(input.category, 'Category');
  const location = requireTerm(input.location, 'Location');
  const keywords = collectKeywords(input.keywords);
  const exactMatch = input.exactMatch ?? true;

  const configuredSite = input.site === undefined ? DEFAULT_SEARCH_SITE : input.site;
  const site = configuredSite ? normalizeSite(configuredSite) : '';

  const configuredCountry =
    input.country === undefined ? DEFAULT_SEARCH_COUNTRY : input.country;
  const country = configuredCountry ? sanitizeTerm(configuredCountry) : '';

  const parts: string[] = [];

  if (site) {
    parts.push(`site:${site}`);
  }

  parts.push(formatTerm(category, exactMatch));

  for (const keyword of keywords) {
    parts.push(formatTerm(keyword, exactMatch));
  }

  parts.push(formatTerm(location, exactMatch));

  if (country) {
    parts.push(country);
  }

  return parts.join(' ');
}

export function buildBraveSearchQueries(input: BraveQueryInput): BraveQueryPlan {
  return {
    facebook: buildBraveSearchQuery({
      ...input,
      site: input.site === undefined ? DEFAULT_SEARCH_SITE : input.site,
    }),
    website: buildBraveSearchQuery({ ...input, site: null }),
  };
}
