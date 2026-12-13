import type {
  AiQualificationLeadContext,
  AiQualificationProvider,
  AiQualificationRequest,
  AiQualificationResult,
  OutreachLanguage,
} from './ai.interface.js';

export const MOCK_AI_PROVIDER_NAME = 'MOCK_AI';

/** Maximum length of a stored evidence snippet. */
export const MAX_MOCK_EVIDENCE_LENGTH = 180;

const SUPPORTED_LANGUAGES: readonly OutreachLanguage[] = ['bn', 'en'];

interface CategoryCatalog {
  readonly match: readonly string[];
  readonly products: readonly string[];
}

/**
 * Category-aware product catalogs keep mock output realistic for the common
 * DokanMela verticals while still being fully deterministic.
 */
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
    'পণ্য',
    'কালেকশন',
    'সংগ্রহ',
    'নতুন ডিজাইন',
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
  'কিনতে',
  'ডেলিভারি',
  'কার্ট',
];

type EvidenceOrigin = 'WEBSITE' | 'FACEBOOK';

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

/** Word-boundary match for ASCII cues; substring match for Bangla cues. */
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

/**
 * Builds a readable snippet around the first matching cue so evidence reads
 * like a real page excerpt instead of an arbitrary prefix.
 */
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

/**
 * Products turn up in evidence first; otherwise the category catalog is used as
 * a realistic fallback. Ordering is stable so re-runs never churn the output.
 */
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

function collectEvidenceSurfaces(
  lead: AiQualificationLeadContext
): EvidenceSurface[] {
  const surfaces: EvidenceSurface[] = [];
  const websiteText = normalizeText(lead.websiteEvidence);
  const facebookText = normalizeText(lead.facebookEvidence);

  if (websiteText) {
    surfaces.push({
      origin: 'WEBSITE',
      text: websiteText,
      url: normalizeText(lead.websiteUrl) || null,
    });
  }

  if (facebookText) {
    surfaces.push({
      origin: 'FACEBOOK',
      text: facebookText,
      url: normalizeText(lead.facebookUrl) || null,
    });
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
      return {
        origin: surface.origin,
        snippet,
        url: surface.url,
      };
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
  return `${items.slice(0, -1).join(', ')} ${conjunction} ${
    items[items.length - 1]
  }`;
}

function buildBusinessSummary(
  lead: AiQualificationLeadContext,
  products: readonly string[],
  hasProductShowcase: boolean
): string {
  const businessName = normalizeText(lead.businessName) || 'This business';
  const category = normalizeText(lead.category) || 'retail';
  const location = normalizeText(lead.location) || 'Bangladesh';
  const productText = hasProductShowcase
    ? `Public evidence highlights ${formatList(products.slice(0, 3), 'en')}.`
    : 'Public evidence does not clearly show a product catalog yet.';

  return `${businessName} is a ${category} business in ${location}. ${productText}`;
}

function buildFitPitch(
  lead: AiQualificationLeadContext,
  products: readonly string[],
  language: OutreachLanguage
): string {
  const businessName = normalizeText(lead.businessName) || 'this business';
  const location = normalizeText(lead.location) || 'Bangladesh';
  const productText = formatList(products.slice(0, 3), language);

  if (language === 'bn') {
    return (
      `দোকানমেলা ${businessName}-কে একটি প্রস্তুত অনলাইন স্টোরফ্রন্ট দিতে পারে, ` +
      `যেখানে ${productText} সহজে প্রদর্শন করা যাবে, ফেসবুক ও ফোনে অর্ডার নেওয়া যাবে ` +
      `এবং নিজস্ব ওয়েবসাইট বানানোর খরচ ছাড়াই ${location}-এর আরও ক্রেতার কাছে পৌঁছানো যাবে।`
    );
  }

  return (
    `DokanMela gives ${businessName} a ready-made online storefront to showcase ` +
    `${productText}, take orders over Facebook and phone, and reach more customers ` +
    `in ${location} without the cost of building a website from scratch.`
  );
}

/**
 * Recommends an outreach channel using only contact details supplied in the
 * request, so the mock never invents a phone number or email address.
 */
function buildRecommendedOutreach(
  lead: AiQualificationLeadContext,
  language: OutreachLanguage
): string {
  const businessName = normalizeText(lead.businessName) || 'the business';
  const phone = normalizeText(lead.contactPhone);
  const email = normalizeText(lead.contactEmail);
  const facebookUrl = normalizeText(lead.facebookUrl);
  const websiteUrl = normalizeText(lead.websiteUrl);

  if (phone) {
    return language === 'bn'
      ? `${phone} নম্বরে হোয়াটসঅ্যাপে যোগাযোগ করে দোকানমেলার অনলাইন স্টোরফ্রন্ট ও অর্ডার ব্যবস্থাপনার সংক্ষিপ্ত ডেমো দেওয়ার প্রস্তাব দিন।`
      : `Send a WhatsApp message to ${phone} introducing DokanMela's online storefront and offer a short demo of its order management.`;
  }

  if (email) {
    return language === 'bn'
      ? `${email} ঠিকানায় ইমেইল করে দোকানমেলার স্টোরফ্রন্ট সুবিধা এবং একটি সংক্ষিপ্ত ডেমো তুলে ধরুন।`
      : `Email ${email} with a short introduction to DokanMela's storefront and a demo offer.`;
  }

  if (facebookUrl) {
    return language === 'bn'
      ? `${businessName}-এর ফেসবুক পেজ (${facebookUrl}) ইনবক্সে দোকানমেলার অনলাইন স্টোরফ্রন্ট ও অর্ডার সুবিধা সম্পর্কে বার্তা দিন।`
      : `Message ${businessName} at ${facebookUrl} on Facebook to introduce DokanMela's online storefront and ordering features.`;
  }

  if (websiteUrl) {
    return language === 'bn'
      ? `${businessName}-এর ওয়েবসাইটের (${websiteUrl}) যোগাযোগ ফর্ম বা পাবলিক ইমেইলের মাধ্যমে দোকানমেলার স্টোরফ্রন্ট সুবিধা জানান।`
      : `Use the public contact form or email on ${businessName}'s website (${websiteUrl}) to introduce DokanMela's storefront.`;
  }

  return language === 'bn'
    ? `পাবলিক অনলাইন প্রোফাইল খুঁজে ${businessName}-এর সাথে যোগাযোগ করুন এবং দোকানমেলার স্টোরফ্রন্ট সুবিধা সম্পর্কে জানান।`
    : `Find a public online profile for ${businessName}, then introduce DokanMela's storefront and ordering features.`;
}

/**
 * Deterministic, offline AI qualification provider used when
 * `USE_MOCK_PROVIDERS=true`.
 *
 * It produces the same structured shape as the live Gemini provider, including
 * evidence snippets and URLs, bilingual sales copy, and an outreach channel
 * chosen strictly from the supplied lead context.
 */
export class MockAiQualificationProvider implements AiQualificationProvider {
  readonly name = MOCK_AI_PROVIDER_NAME;

  async qualify(input: AiQualificationRequest): Promise<AiQualificationResult> {
    const language = normalizeLanguage(input.outreachLanguage);
    const lead = input.lead ?? ({} as AiQualificationLeadContext);

    const surfaces = collectEvidenceSurfaces(lead);
    const productEvidence = matchEvidence(surfaces, PRODUCT_CUES);
    const orderingEvidence = matchEvidence(surfaces, ORDERING_CUES);
    const combinedEvidence =
      surfaces.map(surface => surface.text).join(' ') || null;

    const products = identifyProducts(lead.category, combinedEvidence);
    const hasProductShowcase = productEvidence !== null;

    return {
      businessSummary: buildBusinessSummary(lead, products, hasProductShowcase),
      identifiedProducts: products,
      hasProductShowcase,
      productEvidenceSnippet: productEvidence?.snippet ?? null,
      productEvidenceUrl: productEvidence?.url ?? null,
      hasOnlineOrdering: orderingEvidence !== null,
      orderingEvidenceSnippet: orderingEvidence?.snippet ?? null,
      orderingEvidenceUrl: orderingEvidence?.url ?? null,
      dokanMelaFitPitch: buildFitPitch(lead, products, language),
      recommendedOutreach: buildRecommendedOutreach(lead, language),
      outreachLanguage: language,
      rawModelResponse: {
        mock: true,
        provider: MOCK_AI_PROVIDER_NAME,
        language,
        hasProductShowcase,
        hasOnlineOrdering: orderingEvidence !== null,
        evidenceSources: surfaces.map(surface => surface.origin),
      },
    };
  }
}

/** Convenience factory mirroring the other mock provider modules. */
export function createMockAiProvider(): MockAiQualificationProvider {
  return new MockAiQualificationProvider();
}
