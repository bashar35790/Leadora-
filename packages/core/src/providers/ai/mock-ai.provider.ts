import {
  validateProviderQualificationOutput,
  type AiQualificationProvider,
  type OutreachLanguage,
  type QualificationInput,
  type QualificationProviderOutput,
  type QualificationSnippet,
} from './ai.interface.js';

export const MOCK_AI_PROVIDER_NAME = 'mock';
export const MOCK_AI_MODEL_NAME = 'mock';

/** Maximum length of a stored evidence snippet. */
export const MAX_MOCK_EVIDENCE_LENGTH = 180;

const SUPPORTED_LANGUAGES: readonly OutreachLanguage[] = ['bn', 'en'];

interface CategoryCatalog {
  readonly match: readonly string[];
  readonly products: readonly string[];
}

const CATEGORY_CATALOGS: readonly CategoryCatalog[] = [
  {
    match: ['cloth', 'fashion', 'boutique', 'apparel', 'garment'],
    products: ['Panjabi', 'Saree', 'Kurti', 'Three-piece'],
  },
  {
    match: ['cosmetic', 'beauty', 'skin', 'makeup', 'perfume'],
    products: ['Skincare serum', 'Makeup kit', 'Face wash', 'Perfume'],
  },
  {
    match: ['shoe', 'footwear', 'sandal', 'sneaker', 'leather'],
    products: ['Sneakers', 'Sandals', 'Formal shoes', 'Loafers'],
  },
  {
    match: ['food', 'restaurant', 'bakery', 'grocery', 'catering'],
    products: [
      'Signature dishes',
      'Daily groceries',
      'Snack packs',
      'Gift hampers',
    ],
  },
  {
    match: ['electronic', 'gadget', 'mobile', 'computer', 'appliance'],
    products: [
      'Mobile accessories',
      'Smart devices',
      'Computer accessories',
      'Warranty support',
    ],
  },
  {
    match: ['jewel', 'gold', 'ornament', 'accessor'],
    products: [
      'Gold ornaments',
      'Silver jewellery',
      'Bridal sets',
      'Custom designs',
    ],
  },
];

const PRODUCT_CUES: readonly string[] = [
  ...new Set([
    ...CATEGORY_CATALOGS.flatMap(catalog => catalog.products),
    'product',
    'products',
    'collection',
    'catalog',
    'catalogue',
    'showcase',
    'new arrival',
    'new arrivals',
    'shop',
    'store',
    'পাঞ্জাবি',
    'শাড়ি',
    'কুর্তি',
    'কালেকশন',
  ]),
];

const ORDERING_CUES: readonly string[] = [
  'order',
  'ordering',
  'checkout',
  'cart',
  'buy now',
  'add to cart',
  'purchase',
  'home delivery',
  'delivery',
  'cash on delivery',
  'অর্ডার',
  'কিনুন',
  'হোম ডেলিভারি',
  'ক্যাশ অন ডেলিভারি',
];

type EvidenceOrigin = 'WEBSITE' | 'FACEBOOK' | 'PUBLIC';

interface EvidenceSurface {
  origin: EvidenceOrigin;
  text: string;
  url: string | null;
}

interface MatchedEvidence {
  origin: EvidenceOrigin;
  snippet: string;
  url: string | null;
}

function normalizeText(value: string | null | undefined): string {
  return (value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
}

function normalizeLanguage(value: OutreachLanguage): OutreachLanguage {
  if (!SUPPORTED_LANGUAGES.includes(value)) {
    throw new Error(`Unsupported outreach language: ${String(value)}`);
  }
  return value;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsCue(haystack: string, cue: string): boolean {
  const needle = cue.toLowerCase();
  if (/^[a-z0-9 ]+$/.test(needle)) {
    return new RegExp(
      `(?:^|[^a-z0-9])${escapeRegExp(needle)}(?:$|[^a-z0-9])`,
      'i'
    ).test(haystack);
  }
  return haystack.includes(needle);
}

function firstMatchingCue(
  haystack: string,
  cues: readonly string[]
): string | null {
  for (const cue of cues) {
    if (containsCue(haystack, cue)) {
      return cue;
    }
  }
  return null;
}

export function extractMockEvidenceSnippet(
  text: string,
  cues: readonly string[],
  maxLength: number = MAX_MOCK_EVIDENCE_LENGTH
): string | null {
  const normalized = normalizeText(text);
  if (!normalized) {
    return null;
  }
  const cue = firstMatchingCue(normalized, cues);
  const index = cue ? normalized.toLowerCase().indexOf(cue.toLowerCase()) : -1;
  const windowStart =
    index > 60 ? normalized.lastIndexOf(' ', index - 60) + 1 : 0;
  const window = normalized.slice(windowStart, windowStart + maxLength);
  const trimmed =
    window.length < normalized.length ? `${window.trim()}…` : window;
  return trimmed.trim();
}

function resolveCatalog(category: string): readonly string[] {
  const normalized = normalizeText(category).toLowerCase();
  const catalog = CATEGORY_CATALOGS.find(entry =>
    entry.match.some(token => normalized.includes(token))
  );
  if (catalog) {
    return catalog.products;
  }
  const label = normalizeText(category) || 'Retail';
  return [`${label} products`, 'Featured collection', 'Seasonal offers'];
}

function identifyProducts(
  category: string,
  evidenceText: string | null
): string[] {
  const catalog = resolveCatalog(category);
  if (!evidenceText) {
    return catalog.slice(0, 4);
  }
  const mentioned = catalog.filter(product =>
    containsCue(evidenceText, product)
  );
  const remaining = catalog.filter(product => !mentioned.includes(product));
  return [...mentioned, ...remaining].slice(0, 4);
}

function surfaceOrigin(source: string | null | undefined): EvidenceOrigin {
  const normalized = (source ?? '').toUpperCase();
  if (normalized.includes('FACEBOOK') || normalized.includes('META')) {
    return 'FACEBOOK';
  }
  if (normalized.includes('WEBSITE') || normalized.includes('OSM')) {
    return 'WEBSITE';
  }
  return 'PUBLIC';
}

function collectEvidenceSurfaces(input: QualificationInput): EvidenceSurface[] {
  const surfaces: EvidenceSurface[] = [];
  for (const snippet of input.publicSnippets ?? []) {
    const text = normalizeText(snippet.text);
    if (text) {
      surfaces.push({
        origin: surfaceOrigin(snippet.source),
        text,
        url: normalizeText(snippet.sourceUrl) || null,
      });
    }
  }
  return surfaces;
}

function matchEvidence(
  surfaces: readonly EvidenceSurface[],
  cues: readonly string[]
): MatchedEvidence | null {
  for (const surface of surfaces) {
    const snippet = extractMockEvidenceSnippet(surface.text, cues);
    if (snippet && firstMatchingCue(surface.text, cues)) {
      return { origin: surface.origin, snippet, url: surface.url };
    }
  }
  return null;
}

function formatList(
  items: readonly string[],
  language: OutreachLanguage
): string {
  if (items.length === 0) {
    return language === 'bn' ? 'পণ্যসমূহ' : 'products';
  }
  if (items.length === 1) {
    return items[0];
  }
  const conjunction = language === 'bn' ? 'এবং' : 'and';
  return `${items.slice(0, -1).join(', ')} ${conjunction} ${items[items.length - 1]}`;
}

function buildBusinessSummary(
  input: QualificationInput,
  products: readonly string[],
  hasProductShowcase: boolean
): string {
  const businessName = normalizeText(input.businessName) || 'This business';
  const category = normalizeText(input.category) || 'retail';
  const location = normalizeText(input.location) || 'Bangladesh';
  const productText = hasProductShowcase
    ? `Public evidence highlights ${formatList(products.slice(0, 3), 'en')}.`
    : 'Public evidence does not clearly show a product catalog yet.';
  return `${businessName} is a ${category} business in ${location}. ${productText}`;
}

function buildFitPitch(
  input: QualificationInput,
  products: readonly string[],
  language: OutreachLanguage
): string {
  const businessName = normalizeText(input.businessName) || 'this business';
  const location = normalizeText(input.location) || 'Bangladesh';
  const productText = formatList(products.slice(0, 3), language);

  if (language === 'bn') {
    return (
      `দোকানমেলা ${businessName}-কে একটি প্রস্তুত অনলাইন স্টোরফ্রন্ট দেয়, যেখানে ` +
      `${productText} সহজে দেখানো ও অর্ডার নেওয়া যায় এবং ${location}-এর বেশি গ্রাহকের কাছে পৌঁছানো যায়। ` +
      `নিজের ওয়েবসাইট বানানোর ঝামেলা ছাড়াই ফেসবুক ও ফোনে অর্ডার পরিচালনা করা যায়।`
    );
  }

  return (
    `DokanMela gives ${businessName} a ready-made online storefront to showcase ` +
    `${productText}, take orders over Facebook and phone, and reach more customers ` +
    `in ${location} without the cost of building a website from scratch.`
  );
}

function buildRecommendedOutreach(
  input: QualificationInput,
  language: OutreachLanguage
): string {
  const businessName = normalizeText(input.businessName) || 'the business';
  const phone = normalizeText(input.publicPhone);
  const email = normalizeText(input.publicEmail);
  const sourceUrls = (input.sourceUrls ?? []).map(url => normalizeText(url));
  const facebookUrl = sourceUrls.find(url =>
    /facebook\.com|fb\.com/i.test(url)
  );
  const websiteUrl = sourceUrls.find(
    url => url && !/facebook\.com|fb\.com/i.test(url)
  );

  if (phone) {
    return language === 'bn'
      ? `${phone} নম্বরে হোয়াটসঅ্যাপ করে ${businessName}-কে দোকানমেলার অনলাইন স্টোরফ্রন্ট ও অর্ডার ব্যবস্থাপনার একটি সংক্ষিপ্ত ডেমো দিন।`
      : `Send a WhatsApp message to ${phone} introducing DokanMela's online storefront and offer a short demo of its order management.`;
  }
  if (email) {
    return language === 'bn'
      ? `${email} ঠিকানায় ${businessName}-কে দোকানমেলার স্টোরফ্রন্ট ও একটি সংক্ষিপ্ত ডেমোর প্রস্তাব পাঠান।`
      : `Email ${email} with a short introduction to DokanMela's storefront and a demo offer.`;
  }
  if (facebookUrl) {
    return language === 'bn'
      ? `ফেসবুকে ${facebookUrl} পাতায় ${businessName}-কে দোকানমেলার অনলাইন স্টোরফ্রন্ট ও অর্ডার সুবিধা সম্পর্কে বার্তা পাঠান।`
      : `Message ${businessName} at ${facebookUrl} on Facebook to introduce DokanMela's online storefront and ordering features.`;
  }
  if (websiteUrl) {
    return language === 'bn'
      ? `${websiteUrl} ওয়েবসাইটের প্রকাশ্য যোগাযোগমাধ্যমে ${businessName}-কে দোকানমেলার স্টোরফ্রন্ট সম্পর্কে জানান।`
      : `Use the public contact form or email on ${businessName}'s website (${websiteUrl}) to introduce DokanMela's storefront.`;
  }
  return language === 'bn'
    ? `${businessName}-এর জন্য একটি প্রকাশ্য অনলাইন প্রোফাইল খুঁজে দোকানমেলার স্টোরফ্রন্ট ও অর্ডার সুবিধা সম্পর্কে জানান।`
    : `Find a public online profile for ${businessName}, then introduce DokanMela's storefront and ordering features.`;
}

/**
 * Deterministic, offline AI qualification provider used when
 * `USE_MOCK_PROVIDERS=true`. Implements the same unified `qualify(input)`
 * contract and shared Zod validation as live providers.
 */
export class MockAiQualificationProvider implements AiQualificationProvider {
  readonly name = MOCK_AI_PROVIDER_NAME;
  readonly providerName = MOCK_AI_PROVIDER_NAME;
  readonly modelName = MOCK_AI_MODEL_NAME;

  async qualify(
    input: QualificationInput
  ): Promise<QualificationProviderOutput> {
    const language = normalizeLanguage(input.outreachLanguage);
    const surfaces = collectEvidenceSurfaces(input);
    const productEvidence = matchEvidence(surfaces, PRODUCT_CUES);
    const orderingEvidence = matchEvidence(surfaces, ORDERING_CUES);
    const combinedEvidence =
      surfaces.map(surface => surface.text).join(' ') || null;
    const products = identifyProducts(input.category ?? '', combinedEvidence);
    const hasProductShowcase = productEvidence !== null;

    const draft = {
      businessSummary: buildBusinessSummary(
        input,
        products,
        hasProductShowcase
      ),
      identifiedProducts: products,
      hasProductShowcase,
      productEvidenceSnippet: productEvidence?.snippet ?? null,
      productEvidenceUrl: productEvidence?.url ?? null,
      hasOnlineOrdering: orderingEvidence !== null,
      orderingEvidenceSnippet: orderingEvidence?.snippet ?? null,
      orderingEvidenceUrl: orderingEvidence?.url ?? null,
      dokanMelaFitPitch: buildFitPitch(input, products, language),
      recommendedOutreach: buildRecommendedOutreach(input, language),
      outreachLanguage: language,
    };

    return validateProviderQualificationOutput(
      draft,
      input,
      this.name,
      MOCK_AI_MODEL_NAME,
      {
        mock: true,
        provider: MOCK_AI_PROVIDER_NAME,
        model: MOCK_AI_MODEL_NAME,
        language,
        hasProductShowcase,
        hasOnlineOrdering: orderingEvidence !== null,
        evidenceSources: surfaces.map(surface => surface.origin),
      }
    );
  }
}

export function createMockAiProvider(): MockAiQualificationProvider {
  return new MockAiQualificationProvider();
}

/** Type guard used by tests and legacy callers. */
export function isQualificationSnippet(
  value: unknown
): value is QualificationSnippet {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { text?: unknown }).text === 'string'
  );
}
