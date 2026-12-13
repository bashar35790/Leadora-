import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import { WebsiteStatus } from '@dokanmela/shared';
import {
  LEAD_SCORE_WEIGHTS,
  MAX_LEAD_SCORE,
  ScoringService,
  calculateLeadScore,
  type LeadScoringInput,
} from './scoring.service.js';

const NOW = new Date('2026-12-13T16:00:00.000Z');

const fullInput: LeadScoringInput = {
  hasActiveFacebook: true,
  websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
  hasPublicPhone: true,
  hasPublicEmail: true,
  aiQualification: {
    hasProductShowcase: true,
    productEvidenceSnippet: 'New panjabi and saree collection',
    hasOnlineOrdering: true,
    orderingEvidenceSnippet: 'Add to cart and cash on delivery',
  },
};

interface UpdateArgs {
  where: { id: string };
  data: {
    totalScore: number;
    scoreBreakdown: {
      upsert: {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      };
    };
  };
  include: { scoreBreakdown: true };
}

function createMockClient(scoreBreakdown: unknown = undefined) {
  const update = vi.fn(async (args: UpdateArgs) => ({
    id: args.where.id,
    totalScore: args.data.totalScore,
    scoreBreakdown:
      scoreBreakdown === undefined
        ? {
            id: 'score-1',
            leadId: args.where.id,
            ...args.data.scoreBreakdown.upsert.create,
          }
        : scoreBreakdown,
  }));

  return {
    client: { lead: { update } } as unknown as PrismaClient,
    update,
  };
}

describe('calculateLeadScore weights', () => {
  it('exposes the deterministic weight table', () => {
    expect(LEAD_SCORE_WEIGHTS).toEqual({
      activeFacebook: 20,
      noWebsite: 30,
      unknownWebsite: 10,
      publicPhone: 15,
      publicEmail: 15,
      productActivity: 10,
      onlineOrdering: 10,
    });
    expect(MAX_LEAD_SCORE).toBe(100);
  });

  it('awards the maximum 100 points for a fully proven lead', () => {
    expect(calculateLeadScore(fullInput)).toEqual({
      activeFacebookScore: 20,
      noWebsiteScore: 30,
      phoneAvailableScore: 15,
      emailAvailableScore: 15,
      productActivityScore: 10,
      onlineOrderingScore: 10,
      totalScore: 100,
    });
  });

  it('awards zero for a lead with no positive signals', () => {
    expect(
      calculateLeadScore({
        hasActiveFacebook: false,
        websiteStatus: WebsiteStatus.HAS_WEBSITE,
        hasPublicPhone: false,
        hasPublicEmail: false,
        aiQualification: null,
      })
    ).toEqual({
      activeFacebookScore: 0,
      noWebsiteScore: 0,
      phoneAvailableScore: 0,
      emailAvailableScore: 0,
      productActivityScore: 0,
      onlineOrderingScore: 0,
      totalScore: 0,
    });
  });
});

describe('calculateLeadScore component edge cases', () => {
  it('scores an active Facebook presence at 20 points', () => {
    expect(
      calculateLeadScore({ ...fullInput, hasActiveFacebook: false }).totalScore
    ).toBe(80);
  });

  it('scores a verified missing website at 30 points', () => {
    const score = calculateLeadScore({
      ...fullInput,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    });

    expect(score.noWebsiteScore).toBe(30);
    expect(score.totalScore).toBe(100);
  });

  it('scores an unknown website at 10 points', () => {
    const score = calculateLeadScore({
      ...fullInput,
      websiteStatus: WebsiteStatus.UNKNOWN,
    });

    expect(score.noWebsiteScore).toBe(10);
    expect(score.totalScore).toBe(80);
  });

  it('scores an existing website at 0 points', () => {
    const score = calculateLeadScore({
      ...fullInput,
      websiteStatus: WebsiteStatus.HAS_WEBSITE,
    });

    expect(score.noWebsiteScore).toBe(0);
    expect(score.totalScore).toBe(70);
  });

  it('scores public phone and email availability independently', () => {
    expect(
      calculateLeadScore({ ...fullInput, hasPublicPhone: false }).totalScore
    ).toBe(85);
    expect(
      calculateLeadScore({ ...fullInput, hasPublicEmail: false }).totalScore
    ).toBe(85);
    expect(
      calculateLeadScore({
        ...fullInput,
        hasPublicPhone: false,
        hasPublicEmail: false,
      }).totalScore
    ).toBe(70);
  });

  it('awards no AI points when a lead is not qualified', () => {
    const score = calculateLeadScore({
      ...fullInput,
      aiQualification: null,
    });

    expect(score.productActivityScore).toBe(0);
    expect(score.onlineOrderingScore).toBe(0);
    expect(score.totalScore).toBe(80);
  });
});

describe('calculateLeadScore evidence validation', () => {
  it('awards product points only for true flag plus non-empty snippet', () => {
    expect(
      calculateLeadScore({
        ...fullInput,
        aiQualification: {
          hasProductShowcase: true,
          productEvidenceSnippet: 'Panjabi collection',
          hasOnlineOrdering: false,
          orderingEvidenceSnippet: null,
        },
      }).productActivityScore
    ).toBe(10);
  });

  it('withholds product points for a true flag without a snippet', () => {
    for (const snippet of [null, undefined, '', '   ', '\n\t ']) {
      const score = calculateLeadScore({
        ...fullInput,
        aiQualification: {
          hasProductShowcase: true,
          productEvidenceSnippet: snippet,
          hasOnlineOrdering: false,
          orderingEvidenceSnippet: null,
        },
      });

      expect(score.productActivityScore).toBe(0);
      expect(score.totalScore).toBe(80);
    }
  });

  it('withholds product points for a false flag even with a snippet', () => {
    const score = calculateLeadScore({
      ...fullInput,
      aiQualification: {
        hasProductShowcase: false,
        productEvidenceSnippet: 'Looks like a product listing',
        hasOnlineOrdering: false,
        orderingEvidenceSnippet: null,
      },
    });

    expect(score.productActivityScore).toBe(0);
    expect(score.totalScore).toBe(80);
  });

  it('awards ordering points only for true flag plus non-empty snippet', () => {
    expect(
      calculateLeadScore({
        ...fullInput,
        aiQualification: {
          hasProductShowcase: false,
          productEvidenceSnippet: null,
          hasOnlineOrdering: true,
          orderingEvidenceSnippet: 'Add to cart',
        },
      }).onlineOrderingScore
    ).toBe(10);
  });

  it('withholds ordering points for a true flag without a snippet', () => {
    for (const snippet of [null, undefined, '', '   ']) {
      const score = calculateLeadScore({
        ...fullInput,
        aiQualification: {
          hasProductShowcase: false,
          productEvidenceSnippet: null,
          hasOnlineOrdering: true,
          orderingEvidenceSnippet: snippet,
        },
      });

      expect(score.onlineOrderingScore).toBe(0);
      expect(score.totalScore).toBe(80);
    }
  });

  it('withholds ordering points for a false flag even with a snippet', () => {
    const score = calculateLeadScore({
      ...fullInput,
      aiQualification: {
        hasProductShowcase: false,
        productEvidenceSnippet: null,
        hasOnlineOrdering: false,
        orderingEvidenceSnippet: 'Order online',
      },
    });

    expect(score.onlineOrderingScore).toBe(0);
    expect(score.totalScore).toBe(80);
  });

  it('withholds both AI points when both snippets are empty', () => {
    const score = calculateLeadScore({
      ...fullInput,
      aiQualification: {
        hasProductShowcase: true,
        productEvidenceSnippet: '   ',
        hasOnlineOrdering: true,
        orderingEvidenceSnippet: '',
      },
    });

    expect(score.productActivityScore).toBe(0);
    expect(score.onlineOrderingScore).toBe(0);
    expect(score.totalScore).toBe(80);
  });

  it('never exceeds the 100 point maximum across representative inputs', () => {
    const statuses = [
      WebsiteStatus.HAS_WEBSITE,
      WebsiteStatus.NO_WEBSITE_FOUND,
      WebsiteStatus.UNKNOWN,
    ];
    const snippets = [null, '', 'evidence'];

    for (const websiteStatus of statuses) {
      for (const productSnippet of snippets) {
        for (const orderingSnippet of snippets) {
          const score = calculateLeadScore({
            hasActiveFacebook: true,
            websiteStatus,
            hasPublicPhone: true,
            hasPublicEmail: true,
            aiQualification: {
              hasProductShowcase: true,
              productEvidenceSnippet: productSnippet,
              hasOnlineOrdering: true,
              orderingEvidenceSnippet: orderingSnippet,
            },
          });
          const componentSum =
            score.activeFacebookScore +
            score.noWebsiteScore +
            score.phoneAvailableScore +
            score.emailAvailableScore +
            score.productActivityScore +
            score.onlineOrderingScore;

          expect(score.totalScore).toBe(componentSum);
          expect(score.totalScore).toBeGreaterThanOrEqual(0);
          expect(score.totalScore).toBeLessThanOrEqual(MAX_LEAD_SCORE);
        }
      }
    }
  });

  it('is deterministic for identical input', () => {
    expect(calculateLeadScore(fullInput)).toEqual(
      calculateLeadScore(fullInput)
    );
    expect(calculateLeadScore({ ...fullInput })).toEqual(
      calculateLeadScore(fullInput)
    );
  });
});

describe('ScoringService persistence', () => {
  it('upserts the breakdown and total score in one lead update', async () => {
    const { client, update } = createMockClient();
    const service = new ScoringService(client);

    const score = await service.scoreLead({
      leadId: ' lead-1 ',
      ...fullInput,
      now: NOW,
    });

    expect(update).toHaveBeenCalledTimes(1);
    const args = update.mock.calls[0][0] as UpdateArgs;
    expect(args.where).toEqual({ id: 'lead-1' });
    expect(args.include).toEqual({ scoreBreakdown: true });
    expect(args.data.totalScore).toBe(100);
    expect(args.data.scoreBreakdown.upsert.create).toEqual({
      activeFacebookScore: 20,
      noWebsiteScore: 30,
      phoneAvailableScore: 15,
      emailAvailableScore: 15,
      productActivityScore: 10,
      onlineOrderingScore: 10,
      totalScore: 100,
      calculatedAt: NOW,
    });
    expect(args.data.scoreBreakdown.upsert.update).toEqual(
      args.data.scoreBreakdown.upsert.create
    );

    expect(score.totalScore).toBe(100);
    expect(score.leadId).toBe('lead-1');
    expect(score.calculatedAt).toBe(NOW);
  });

  it('defaults calculatedAt to now and preserves explicit timestamps', async () => {
    const { client, update } = createMockClient();
    const service = new ScoringService(client);
    const before = Date.now();

    await service.scoreLead({ leadId: 'lead-1', ...fullInput });
    await service.scoreLead({ leadId: 'lead-2', ...fullInput, now: NOW });

    const first = update.mock.calls[0][0] as UpdateArgs;
    const second = update.mock.calls[1][0] as UpdateArgs;
    const defaulted = first.data.scoreBreakdown.upsert.create
      .calculatedAt as Date;

    expect(defaulted).toBeInstanceOf(Date);
    expect(defaulted.getTime()).toBeGreaterThanOrEqual(before);
    expect(second.data.scoreBreakdown.upsert.create.calculatedAt).toBe(NOW);
  });

  it('exposes the pure calculator through the service', () => {
    const { client } = createMockClient();
    const service = new ScoringService(client);

    expect(service.calculate(fullInput)).toEqual(calculateLeadScore(fullInput));
  });

  it('rejects a blank lead ID before touching the database', async () => {
    const { client, update } = createMockClient();
    const service = new ScoringService(client);

    await expect(
      service.scoreLead({ leadId: '   ', ...fullInput })
    ).rejects.toThrow(/lead ID is required/i);
    expect(update).not.toHaveBeenCalled();
  });

  it('rejects an invalid calculation timestamp', async () => {
    const { client, update } = createMockClient();
    const service = new ScoringService(client);

    await expect(
      service.scoreLead({
        leadId: 'lead-1',
        ...fullInput,
        now: new Date(Number.NaN),
      })
    ).rejects.toThrow(/timestamp must be a valid Date/i);
    expect(update).not.toHaveBeenCalled();
  });

  it('throws if the score breakdown is unexpectedly missing', async () => {
    const { client } = createMockClient(null);
    const service = new ScoringService(client);

    await expect(
      service.scoreLead({ leadId: 'lead-1', ...fullInput })
    ).rejects.toThrow(/was not persisted/i);
  });
});
