import type { LeadScore, PrismaClient } from '@dokanmela/db';
import { prisma as defaultPrisma } from '@dokanmela/db';
import { WebsiteStatus } from '@dokanmela/shared';

/** Deterministic point weights for the 0-100 lead score. */
export const LEAD_SCORE_WEIGHTS = {
  activeFacebook: 20,
  noWebsite: 30,
  unknownWebsite: 10,
  publicPhone: 15,
  publicEmail: 15,
  productActivity: 10,
  onlineOrdering: 10,
} as const;

export const MAX_LEAD_SCORE = 100;

/** Minimal AI qualification evidence needed to award evidence-based points. */
export interface AiScoringEvidence {
  hasProductShowcase: boolean;
  productEvidenceSnippet?: string | null;
  hasOnlineOrdering: boolean;
  orderingEvidenceSnippet?: string | null;
}

export interface LeadScoringInput {
  /** Whether the lead has an active, public Facebook presence. */
  hasActiveFacebook: boolean;
  /** Verified website state from the website checker. */
  websiteStatus: WebsiteStatus;
  /** Whether at least one public phone (or WhatsApp) contact exists. */
  hasPublicPhone: boolean;
  /** Whether at least one public email contact exists. */
  hasPublicEmail: boolean;
  /** AI qualification evidence; absent for unqualified leads. */
  aiQualification?: AiScoringEvidence | null;
}

export interface LeadScoreBreakdown {
  activeFacebookScore: number;
  noWebsiteScore: number;
  phoneAvailableScore: number;
  emailAvailableScore: number;
  productActivityScore: number;
  onlineOrderingScore: number;
  totalScore: number;
}

export interface ScoreLeadInput extends LeadScoringInput {
  leadId: string;
  /** Deterministic calculation timestamp; defaults to now. */
  now?: Date;
}

function hasNonEmptySnippet(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function scoreWebsiteStatus(status: WebsiteStatus): number {
  switch (status) {
    case WebsiteStatus.NO_WEBSITE_FOUND:
      return LEAD_SCORE_WEIGHTS.noWebsite;
    case WebsiteStatus.UNKNOWN:
      return LEAD_SCORE_WEIGHTS.unknownWebsite;
    case WebsiteStatus.HAS_WEBSITE:
      return 0;
    default:
      return 0;
  }
}

/**
 * Deterministic lead score.
 *
 * Evidence-based points are awarded only when the boolean flag is true *and*
 * the corresponding evidence snippet is non-empty. A flag without evidence is
 * treated as unproven and scores zero, so hallucinated positive flags cannot
 * inflate the score.
 */
export function calculateLeadScore(
  input: LeadScoringInput
): LeadScoreBreakdown {
  const activeFacebookScore = input.hasActiveFacebook
    ? LEAD_SCORE_WEIGHTS.activeFacebook
    : 0;
  const noWebsiteScore = scoreWebsiteStatus(input.websiteStatus);
  const phoneAvailableScore = input.hasPublicPhone
    ? LEAD_SCORE_WEIGHTS.publicPhone
    : 0;
  const emailAvailableScore = input.hasPublicEmail
    ? LEAD_SCORE_WEIGHTS.publicEmail
    : 0;
  const qualification = input.aiQualification ?? null;
  const productActivityScore =
    qualification?.hasProductShowcase === true &&
    hasNonEmptySnippet(qualification.productEvidenceSnippet)
      ? LEAD_SCORE_WEIGHTS.productActivity
      : 0;
  const onlineOrderingScore =
    qualification?.hasOnlineOrdering === true &&
    hasNonEmptySnippet(qualification.orderingEvidenceSnippet)
      ? LEAD_SCORE_WEIGHTS.onlineOrdering
      : 0;

  const totalScore =
    activeFacebookScore +
    noWebsiteScore +
    phoneAvailableScore +
    emailAvailableScore +
    productActivityScore +
    onlineOrderingScore;

  return {
    activeFacebookScore,
    noWebsiteScore,
    phoneAvailableScore,
    emailAvailableScore,
    productActivityScore,
    onlineOrderingScore,
    totalScore,
  };
}

function requireLeadId(value: string): string {
  const leadId = (value ?? '').trim();

  if (!leadId) {
    throw new Error('A lead ID is required to calculate a lead score');
  }

  return leadId;
}

function resolveTimestamp(value: Date | undefined): Date {
  if (value === undefined) {
    return new Date();
  }

  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error('The score calculation timestamp must be a valid Date');
  }

  return value;
}

/**
 * Calculates and persists the lead score.
 *
 * The `Lead.totalScore` column and its `LeadScore` breakdown are written in a
 * single nested upsert so the denormalized total can never drift from the
 * breakdown.
 */
export class ScoringService {
  constructor(private readonly client: PrismaClient = defaultPrisma) {}

  calculate(input: LeadScoringInput): LeadScoreBreakdown {
    return calculateLeadScore(input);
  }

  async scoreLead(input: ScoreLeadInput): Promise<LeadScore> {
    const leadId = requireLeadId(input.leadId);
    const calculatedAt = resolveTimestamp(input.now);
    const breakdown = calculateLeadScore(input);
    const data = { ...breakdown, calculatedAt };

    const lead = await this.client.lead.update({
      where: { id: leadId },
      data: {
        totalScore: breakdown.totalScore,
        scoreBreakdown: {
          upsert: {
            create: data,
            update: data,
          },
        },
      },
      include: { scoreBreakdown: true },
    });

    if (!lead.scoreBreakdown) {
      throw new Error(
        `The score breakdown for lead ${leadId} was not persisted`
      );
    }

    return lead.scoreBreakdown;
  }
}
