import { describe, expect, it } from 'vitest';
import type {
  AiQualificationLeadContext,
  AiQualificationResult,
} from '../src/providers/ai/ai.interface.js';
import {
  MAX_MOCK_EVIDENCE_LENGTH,
  MOCK_AI_PROVIDER_NAME,
  MockAiQualificationProvider,
  createMockAiProvider,
  extractMockEvidenceSnippet,
} from '../src/providers/ai/mock-ai.provider.js';
import {
  createProviderFactory,
  hasGeminiApiKey,
} from '../src/providers/provider.factory.js';

const BANGLA_RANGE = /[\u0980-\u09FF]/;

const fullLead: AiQualificationLeadContext = {
  businessName: 'Rongdhonu Boutique',
  category: 'Clothing',
  location: 'Dhanmondi, Dhaka',
  city: 'Dhaka',
  facebookUrl: 'https://facebook.com/rongdhonuboutique',
  websiteUrl: 'https://rongdhonu.example',
  facebookEvidence:
    'Rongdhonu Boutique now offers a new collection of panjabi, saree and kurti. Message us for wholesale prices.',
  websiteEvidence:
    'Our catalogue includes jamdani saree and three-piece sets. Add to cart and enjoy cash on delivery.',
  contactPhone: '+8801712345678',
  contactEmail: 'hello@rongdhonu.example',
};

function createProvider(): MockAiQualificationProvider {
  return new MockAiQualificationProvider();
}

function expectQualificationShape(result: AiQualificationResult): void {
  expect(typeof result.businessSummary).toBe('string');
  expect(result.businessSummary.length).toBeGreaterThan(0);
  expect(Array.isArray(result.identifiedProducts)).toBe(true);

  for (const product of result.identifiedProducts) {
    expect(typeof product).toBe('string');
    expect(product.length).toBeGreaterThan(0);
  }

  expect(typeof result.hasProductShowcase).toBe('boolean');
  expect(
    result.productEvidenceSnippet === null ||
      typeof result.productEvidenceSnippet === 'string'
  ).toBe(true);
  expect(
    result.productEvidenceUrl === null ||
      typeof result.productEvidenceUrl === 'string'
  ).toBe(true);
  expect(typeof result.hasOnlineOrdering).toBe('boolean');
  expect(
    result.orderingEvidenceSnippet === null ||
      typeof result.orderingEvidenceSnippet === 'string'
  ).toBe(true);
  expect(
    result.orderingEvidenceUrl === null ||
      typeof result.orderingEvidenceUrl === 'string'
  ).toBe(true);
  expect(typeof result.dokanMelaFitPitch).toBe('string');
  expect(result.dokanMelaFitPitch.length).toBeGreaterThan(0);
  expect(typeof result.recommendedOutreach).toBe('string');
  expect(result.recommendedOutreach.length).toBeGreaterThan(0);
  expect(['bn', 'en']).toContain(result.outreachLanguage);
}

describe('MockAiQualificationProvider structured output', () => {
  it('exposes the mock provider name and factory', () => {
    expect(createProvider().name).toBe(MOCK_AI_PROVIDER_NAME);
    expect(MOCK_AI_PROVIDER_NAME).toBe('MOCK_AI');
    expect(createMockAiProvider()).toBeInstanceOf(MockAiQualificationProvider);
  });

  it('returns a complete qualification result for a rich lead', async () => {
    const result = await createProvider().qualify({
      lead: fullLead,
      outreachLanguage: 'en',
    });

    expectQualificationShape(result);
    expect(result.businessSummary).toContain('Rongdhonu Boutique');
    expect(result.businessSummary).toContain('Clothing');
    expect(result.businessSummary).toContain('Dhanmondi, Dhaka');

    expect(result.identifiedProducts).toHaveLength(4);
    expect(result.identifiedProducts).toEqual(
      expect.arrayContaining(['Panjabi', 'Saree', 'Kurti', 'Three-piece'])
    );

    expect(result.hasProductShowcase).toBe(true);
    expect(result.productEvidenceSnippet).toContain('catalogue');
    expect(result.productEvidenceUrl).toBe(fullLead.websiteUrl);

    expect(result.hasOnlineOrdering).toBe(true);
    expect(result.orderingEvidenceSnippet).toContain('Add to cart');
    expect(result.orderingEvidenceUrl).toBe(fullLead.websiteUrl);

    expect(result.rawModelResponse).toMatchObject({
      mock: true,
      provider: MOCK_AI_PROVIDER_NAME,
      language: 'en',
      hasProductShowcase: true,
      hasOnlineOrdering: true,
    });
    expect(result.rawModelResponse?.evidenceSources).toEqual([
      'WEBSITE',
      'FACEBOOK',
    ]);
  });

  it('produces a Bangla sales pitch and Bangla outreach suggestion', async () => {
    const result = await createProvider().qualify({
      lead: fullLead,
      outreachLanguage: 'bn',
    });

    expectQualificationShape(result);
    expect(result.outreachLanguage).toBe('bn');
    expect(result.dokanMelaFitPitch).toContain('দোকানমেলা');
    expect(result.dokanMelaFitPitch).toMatch(BANGLA_RANGE);
    expect(result.recommendedOutreach).toMatch(BANGLA_RANGE);
    expect(result.recommendedOutreach).toContain('+8801712345678');
    expect(result.dokanMelaFitPitch).not.toContain('DokanMela gives');
  });

  it('produces an English sales pitch and English outreach suggestion', async () => {
    const result = await createProvider().qualify({
      lead: fullLead,
      outreachLanguage: 'en',
    });

    expect(result.dokanMelaFitPitch).toContain('DokanMela gives');
    expect(result.dokanMelaFitPitch).not.toMatch(BANGLA_RANGE);
    expect(result.recommendedOutreach).toContain('WhatsApp message');
    expect(result.recommendedOutreach).toContain('+8801712345678');
    expect(result.recommendedOutreach).not.toMatch(BANGLA_RANGE);
  });

  it('is deterministic for identical input', async () => {
    const provider = createProvider();
    const first = await provider.qualify({
      lead: fullLead,
      outreachLanguage: 'bn',
    });
    const second = await provider.qualify({
      lead: fullLead,
      outreachLanguage: 'bn',
    });

    expect(second).toEqual(first);
  });

  it('rejects unsupported outreach languages', async () => {
    await expect(
      createProvider().qualify({
        lead: fullLead,
        outreachLanguage: 'fr' as 'en',
      })
    ).rejects.toThrow(/unsupported outreach language/i);
  });
});

describe('MockAiQualificationProvider evidence detection', () => {
  it('sets showcase and ordering flags to false without matching evidence', async () => {
    const result = await createProvider().qualify({
      lead: {
        ...fullLead,
        websiteEvidence: 'Welcome to our page. We are open every day.',
        facebookEvidence: 'Thanks for visiting our profile.',
      },
      outreachLanguage: 'en',
    });

    expect(result.hasProductShowcase).toBe(false);
    expect(result.productEvidenceSnippet).toBeNull();
    expect(result.productEvidenceUrl).toBeNull();
    expect(result.hasOnlineOrdering).toBe(false);
    expect(result.orderingEvidenceSnippet).toBeNull();
    expect(result.orderingEvidenceUrl).toBeNull();
    expect(result.businessSummary).toContain('does not clearly show');
  });

  it('attributes ordering evidence to Facebook when that is the only source', async () => {
    const result = await createProvider().qualify({
      lead: {
        ...fullLead,
        websiteEvidence: 'Panjabi and saree catalogue for the Eid season.',
        facebookEvidence:
          'Order now through Facebook and enjoy cash on delivery inside Dhaka.',
      },
      outreachLanguage: 'en',
    });

    expect(result.hasProductShowcase).toBe(true);
    expect(result.productEvidenceUrl).toBe(fullLead.websiteUrl);
    expect(result.hasOnlineOrdering).toBe(true);
    expect(result.orderingEvidenceSnippet).toContain('Order now');
    expect(result.orderingEvidenceUrl).toBe(fullLead.facebookUrl);
  });

  it('returns safe empty evidence when the lead has no public evidence', async () => {
    const result = await createProvider().qualify({
      lead: {
        businessName: 'New Shop',
        category: 'Cosmetics',
        location: 'Mirpur, Dhaka',
      },
      outreachLanguage: 'bn',
    });

    expectQualificationShape(result);
    expect(result.hasProductShowcase).toBe(false);
    expect(result.hasOnlineOrdering).toBe(false);
    expect(result.productEvidenceSnippet).toBeNull();
    expect(result.orderingEvidenceSnippet).toBeNull();
    expect(result.productEvidenceUrl).toBeNull();
    expect(result.orderingEvidenceUrl).toBeNull();
    expect(result.identifiedProducts).toEqual(
      expect.arrayContaining(['Skincare serum', 'Makeup kit'])
    );
    expect(result.rawModelResponse?.evidenceSources).toEqual([]);
  });

  it('caps evidence snippets and centers them around the cue', async () => {
    const longText = `${'filler text '.repeat(40)}Our new panjabi collection is ready. ${'more filler '.repeat(40)}`;
    const snippet = extractMockEvidenceSnippet(longText, ['panjabi']);

    expect(snippet).not.toBeNull();
    expect(snippet).toContain('panjabi');
    expect(snippet?.length).toBeLessThanOrEqual(MAX_MOCK_EVIDENCE_LENGTH + 1);
    expect(snippet?.endsWith('…')).toBe(true);
  });

  it('returns null for blank evidence text', () => {
    expect(extractMockEvidenceSnippet('   ', ['catalog'])).toBeNull();
  });
});

describe('MockAiQualificationProvider contact guardrails', () => {
  it('never invents a phone number or email when none are supplied', async () => {
    const result = await createProvider().qualify({
      lead: {
        businessName: 'Silent Shop',
        category: 'Shoes',
        location: 'Uttara, Dhaka',
      },
      outreachLanguage: 'en',
    });

    expect(result.recommendedOutreach).not.toMatch(/\+?\d{6,}/);
    expect(result.recommendedOutreach).not.toContain('@');
    expect(result.recommendedOutreach).toContain('public online profile');
  });

  it('falls back to the Facebook page when no phone or email exists', async () => {
    const result = await createProvider().qualify({
      lead: {
        businessName: 'Page Only Shop',
        category: 'Shoes',
        location: 'Uttara, Dhaka',
        facebookUrl: 'https://facebook.com/pageonlyshop',
      },
      outreachLanguage: 'en',
    });

    expect(result.recommendedOutreach).toContain(
      'https://facebook.com/pageonlyshop'
    );
    expect(result.recommendedOutreach).toContain('Facebook');
    expect(result.recommendedOutreach).not.toContain('@');
  });

  it('uses an email when the lead only exposes an email address', async () => {
    const result = await createProvider().qualify({
      lead: {
        businessName: 'Mail Order Shop',
        category: 'Cosmetics',
        location: 'Banani, Dhaka',
        contactEmail: 'sales@example.com',
      },
      outreachLanguage: 'en',
    });

    expect(result.recommendedOutreach).toContain('sales@example.com');
    expect(result.recommendedOutreach).not.toMatch(/\+?\d{6,}/);
  });
});

describe('mock AI provider registration', () => {
  it('is returned by the provider factory when USE_MOCK_PROVIDERS is true', () => {
    const mock = createMockAiProvider();
    const factory = createProviderFactory(
      {
        ai: {
          createMock: () => mock,
          createReal: () => {
            throw new Error('real provider must not be created in mock mode');
          },
          isRealConfigured: hasGeminiApiKey,
        },
      },
      { useMockProviders: true, geminiApiKey: 'configured-key' }
    );

    expect(factory.resolveMode('ai')).toBe('mock');
    expect(factory.createAiProvider()).toBe(mock);
  });
});
