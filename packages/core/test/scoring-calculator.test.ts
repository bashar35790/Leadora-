import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import { WebsiteStatus } from '@dokanmela/shared';
import {
  AiLeadQualificationService,
  LEAD_SCORE_WEIGHTS,
  MAX_LEAD_SCORE,
  ScoringService,
  calculateLeadScore,
  type LeadScoringInput,
} from '../src/index.js';

const NOW = new Date('2026-12-13T09:00:00.000Z');

describe('Lead scoring calculator matrix (Task 5.8)', () => {
  it.each<{
    name: string;
    input: LeadScoringInput;
    expectedTotal: number;
    expectedBreakdown: {
      activeFacebookScore: number;
      noWebsiteScore: number;
      phoneAvailableScore: number;
      emailAvailableScore: number;
      productActivityScore: number;
      onlineOrderingScore: number;
    };
  }>([
    {
      name: 'maximum 100 pts when all verified signals and AI evidence snippets exist',
      input: {
        hasActiveFacebook: true,
        websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
        hasPublicPhone: true,
        hasPublicEmail: true,
        aiQualification: {
          hasProductShowcase: true,
          productEvidenceSnippet: 'Handloom Jamdani saree catalog posted.',
          hasOnlineOrdering: true,
          orderingEvidenceSnippet: 'Inbox to order with nationwide delivery.',
        },
      },
      expectedTotal: 100,
      expectedBreakdown: {
        activeFacebookScore: 20,
        noWebsiteScore: 30,
        phoneAvailableScore: 15,
        emailAvailableScore: 15,
        productActivityScore: 10,
        onlineOrderingScore: 10,
      },
    },
    {
      name: 'high-potential boundary (75 pts): FB + no website + phone + product showcase',
      input: {
        hasActiveFacebook: true,
        websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
        hasPublicPhone: true,
        hasPublicEmail: false,
        aiQualification: {
          hasProductShowcase: true,
          productEvidenceSnippet: 'Latest winter hoodie arrivals with prices.',
          hasOnlineOrdering: false,
          orderingEvidenceSnippet: null,
        },
      },
      expectedTotal: 75,
      expectedBreakdown: {
        activeFacebookScore: 20,
        noWebsiteScore: 30,
        phoneAvailableScore: 15,
        emailAvailableScore: 0,
        productActivityScore: 10,
        onlineOrderingScore: 0,
      },
    },
    {
      name: 'unknown website awards 10 pts instead of 30 pts',
      input: {
        hasActiveFacebook: true,
        websiteStatus: WebsiteStatus.UNKNOWN,
        hasPublicPhone: true,
        hasPublicEmail: true,
        aiQualification: {
          hasProductShowcase: false,
          productEvidenceSnippet: null,
          hasOnlineOrdering: true,
          orderingEvidenceSnippet: 'DM us for cash on delivery.',
        },
      },
      expectedTotal: 70,
      expectedBreakdown: {
        activeFacebookScore: 20,
        noWebsiteScore: 10,
        phoneAvailableScore: 15,
        emailAvailableScore: 15,
        productActivityScore: 0,
        onlineOrderingScore: 10,
      },
    },
    {
      name: 'existing website receives 0 website points',
      input: {
        hasActiveFacebook: true,
        websiteStatus: WebsiteStatus.HAS_WEBSITE,
        hasPublicPhone: true,
        hasPublicEmail: true,
        aiQualification: {
          hasProductShowcase: true,
          productEvidenceSnippet: 'Featured footwear catalog.',
          hasOnlineOrdering: true,
          orderingEvidenceSnippet: 'Checkout online.',
        },
      },
      expectedTotal: 70,
      expectedBreakdown: {
        activeFacebookScore: 20,
        noWebsiteScore: 0,
        phoneAvailableScore: 15,
        emailAvailableScore: 15,
        productActivityScore: 10,
        onlineOrderingScore: 10,
      },
    },
  ])('$name', ({ input, expectedTotal, expectedBreakdown }) => {
    const result = calculateLeadScore(input);

    expect(result).toEqual({
      ...expectedBreakdown,
      totalScore: expectedTotal,
    });

    const componentSum =
      result.activeFacebookScore +
      result.noWebsiteScore +
      result.phoneAvailableScore +
      result.emailAvailableScore +
      result.productActivityScore +
      result.onlineOrderingScore;

    expect(componentSum).toBe(result.totalScore);
    expect(result.totalScore).toBeLessThanOrEqual(MAX_LEAD_SCORE);
  });

  it('denies AI points when flags are true but evidence snippets are empty or whitespace', () => {
    const score = calculateLeadScore({
      hasActiveFacebook: true,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
      hasPublicPhone: false,
      hasPublicEmail: false,
      aiQualification: {
        hasProductShowcase: true,
        productEvidenceSnippet: '   ',
        hasOnlineOrdering: true,
        orderingEvidenceSnippet: '',
      },
    });

    expect(score.productActivityScore).toBe(0);
    expect(score.onlineOrderingScore).toBe(0);
    expect(score.totalScore).toBe(
      LEAD_SCORE_WEIGHTS.activeFacebook + LEAD_SCORE_WEIGHTS.noWebsite
    );
  });

  it('integrates AI qualification output directly into persisted LeadScore totals', async () => {
    const upsertQualification = vi.fn(
      async (args: { create: Record<string, unknown> }) => ({
        id: 'ai-qual-1',
        ...args.create,
      })
    );
    const updateLead = vi.fn(
      async (args: {
        where: { id: string };
        data: {
          qualificationStatus?: string;
          totalScore?: number;
          scoreBreakdown?: {
            upsert: { create: Record<string, unknown> };
          };
        };
      }) => {
        if (!args.data.scoreBreakdown) {
          return {
            id: args.where.id,
            qualificationStatus: args.data.qualificationStatus,
            scoreBreakdown: null,
          };
        }
        return {
          id: args.where.id,
          totalScore: args.data.totalScore,
          scoreBreakdown: {
            id: 'score-1',
            leadId: args.where.id,
            ...args.data.scoreBreakdown.upsert.create,
          },
        };
      }
    );

    const mockPrisma = {
      aiQualification: {
        findUnique: vi.fn(async () => null),
        upsert: upsertQualification,
      },
      lead: {
        update: updateLead,
      },
    } as unknown as PrismaClient;

    const qualificationService = new AiLeadQualificationService({
      client: mockPrisma,
      env: {
        GEMINI_MODEL: 'gemini-2.5-flash',
        USE_MOCK_PROVIDERS: 'true',
      },
    });

    const { qualification } = await qualificationService.qualifyLead({
      leadId: 'lead-bd-202',
      lead: {
        businessName: 'Ruposhi Fashion House',
        category: 'Clothing',
        location: 'Mirpur, Dhaka',
        city: 'Dhaka',
        facebookUrl: 'https://facebook.com/ruposhifashion',
        facebookEvidence:
          'New Eid saree and kurti collection available. Inbox us for cash on delivery across Bangladesh.',
        contactPhone: '+8801712345678',
      },
      outreachLanguage: 'bn',
      now: NOW,
    });

    const scoringService = new ScoringService(mockPrisma);
    const persistedScore = await scoringService.scoreLead({
      leadId: 'lead-bd-202',
      hasActiveFacebook: true,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
      hasPublicPhone: true,
      hasPublicEmail: false,
      aiQualification: qualification,
      now: NOW,
    });

    expect(persistedScore.totalScore).toBe(85);
    expect(persistedScore.productActivityScore).toBe(10);
    expect(persistedScore.onlineOrderingScore).toBe(10);
    const scoreUpdates = updateLead.mock.calls.filter(
      call => call[0].data.scoreBreakdown !== undefined
    );
    expect(scoreUpdates).toHaveLength(1);
    expect(scoreUpdates[0][0].data.totalScore).toBe(85);
  });

  it('rejects empty lead IDs and invalid calculation dates', async () => {
    const scoringService = new ScoringService({} as PrismaClient);

    await expect(
      scoringService.scoreLead({
        leadId: '   ',
        hasActiveFacebook: false,
        websiteStatus: WebsiteStatus.HAS_WEBSITE,
        hasPublicPhone: false,
        hasPublicEmail: false,
      })
    ).rejects.toThrow(/lead ID/i);

    await expect(
      scoringService.scoreLead({
        leadId: 'lead-1',
        hasActiveFacebook: false,
        websiteStatus: WebsiteStatus.HAS_WEBSITE,
        hasPublicPhone: false,
        hasPublicEmail: false,
        now: new Date('invalid'),
      })
    ).rejects.toThrow(/timestamp/i);
  });
});
