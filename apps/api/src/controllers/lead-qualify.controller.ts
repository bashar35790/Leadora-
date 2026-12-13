import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma, Prisma } from '@dokanmela/db';
import type { AiQualification, LeadContact, LeadSource } from '@dokanmela/db';
import {
  AiLeadQualificationService,
  AiQualificationGenerationError,
  AiQualificationValidationError,
  MAX_AI_EVIDENCE_CHARS,
  ScoringService,
  type AiQualificationLeadContext,
  type OutreachLanguage,
} from '@dokanmela/core';
import {
  ContactType,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/shared';
import { AppError } from '../middleware/errorHandler.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

const qualifyLeadBodySchema = z.object({
  outreachLanguage: z.enum(['bn', 'en']).optional(),
  force: z.boolean().optional(),
});

/** Metadata keys that carry identifiers or control flags, not public evidence. */
const NON_EVIDENCE_METADATA_KEYS = new Set([
  'id',
  'externalId',
  'placeId',
  'googlePlaceId',
  'provider',
  'sourceUrl',
  'url',
  'websiteUri',
  'link',
  'ttlDays',
  'collectedAt',
  'refreshAfter',
  'checkedAt',
  'fetchedAt',
  'status',
  'errorCode',
  'configured',
  'verificationStatus',
  'isVerified',
]);

const MAX_EVIDENCE_VALUE_CHARS = 1500;
const MAX_METADATA_DEPTH = 3;

const FACEBOOK_HOST_PATTERN = /(^|\.)facebook\.com$|(^|\.)fb\.com$/i;
const FACEBOOK_PROVIDER_PATTERN = /FACEBOOK|META/i;

type LeadWithQualificationContext = Prisma.LeadGetPayload<{
  include: {
    contacts: true;
    sources: true;
    aiQualification: true;
  };
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function buildSourceUrls(source: LeadSource): string[] {
  return [source.sourceUrl].filter(
    (value): value is string => typeof value === 'string' && value.length > 0
  );
}

function isFacebookSource(source: LeadSource): boolean {
  if (FACEBOOK_PROVIDER_PATTERN.test(source.provider)) {
    return true;
  }

  return buildSourceUrls(source).some(value => {
    try {
      return FACEBOOK_HOST_PATTERN.test(new URL(value).hostname);
    } catch {
      return false;
    }
  });
}

/** Collects readable string values from a source's JSON metadata. */
function collectMetadataText(
  value: unknown,
  depth = 0,
  seen = new Set<string>()
): string[] {
  if (depth > MAX_METADATA_DEPTH || seen.size > 200) {
    return [];
  }

  if (typeof value === 'string') {
    const text = value.replace(/\s+/g, ' ').trim();

    if (!text || seen.has(text)) {
      return [];
    }

    seen.add(text);
    return [text.slice(0, MAX_EVIDENCE_VALUE_CHARS)];
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? [String(value)] : [];
  }

  if (Array.isArray(value)) {
    return value.flatMap(entry => collectMetadataText(entry, depth + 1, seen));
  }

  if (isRecord(value)) {
    return Object.entries(value).flatMap(([key, entry]) =>
      NON_EVIDENCE_METADATA_KEYS.has(key)
        ? []
        : collectMetadataText(entry, depth + 1, seen)
    );
  }

  return [];
}

function buildEvidenceText(sources: readonly LeadSource[]): string {
  const seen = new Set<string>();
  const segments: string[] = [];
  let length = 0;

  for (const source of sources) {
    for (const text of collectMetadataText(source.metadata)) {
      if (seen.has(text)) {
        continue;
      }

      seen.add(text);

      if (length + text.length > MAX_AI_EVIDENCE_CHARS) {
        return segments.join('\n');
      }

      segments.push(text);
      length += text.length + 1;
    }
  }

  return segments.join('\n');
}

function pickContact(
  contacts: readonly LeadContact[],
  types: readonly string[]
): string | null {
  const candidates = contacts.filter(contact => types.includes(contact.type));

  if (candidates.length === 0) {
    return null;
  }

  const verified = candidates.find(
    contact => contact.verificationStatus === 'VERIFIED'
  );
  const value = (verified ?? candidates[0]).value.trim();

  return value.length > 0 ? value : null;
}

function buildQualificationLeadContext(
  lead: LeadWithQualificationContext
): AiQualificationLeadContext {
  const facebookSources = lead.sources.filter(isFacebookSource);
  const websiteSources = lead.sources.filter(
    source => !isFacebookSource(source)
  );

  return {
    businessName: lead.businessName,
    category: lead.category,
    location: lead.location,
    city: lead.city,
    facebookUrl: lead.facebookUrl,
    websiteUrl: lead.websiteUrl,
    facebookEvidence: buildEvidenceText(facebookSources),
    websiteEvidence: buildEvidenceText(websiteSources),
    contactPhone:
      lead.normalizedPhone?.trim() ||
      pickContact(lead.contacts, [ContactType.PHONE, ContactType.WHATSAPP]),
    contactEmail: pickContact(lead.contacts, [ContactType.EMAIL]),
  };
}

async function resolveOutreachLanguage(
  requested: OutreachLanguage | undefined,
  existing: AiQualification | null
): Promise<OutreachLanguage> {
  if (requested) {
    return requested;
  }

  if (
    existing?.outreachLanguage === 'bn' ||
    existing?.outreachLanguage === 'en'
  ) {
    return existing.outreachLanguage;
  }

  const setting = await prisma.appSetting.findUnique({
    where: { key: 'outreachLanguage' },
    select: { value: true },
  });

  if (setting?.value === 'bn' || setting?.value === 'en') {
    return setting.value;
  }

  return 'bn';
}

function hasValidContactType(
  contacts: readonly LeadContact[],
  types: readonly string[]
): boolean {
  return contacts.some(
    contact =>
      types.includes(contact.type) &&
      contact.verificationStatus !== VerificationStatus.INVALID
  );
}

function hasValidPublicPhone(lead: LeadWithQualificationContext): boolean {
  if (
    hasValidContactType(lead.contacts, [
      ContactType.PHONE,
      ContactType.WHATSAPP,
    ])
  ) {
    return true;
  }

  const phone = lead.normalizedPhone?.trim();
  if (!phone) {
    return false;
  }

  return !lead.contacts.some(
    contact =>
      contact.type === ContactType.PHONE &&
      contact.value.trim() === phone &&
      contact.verificationStatus === VerificationStatus.INVALID
  );
}

function mapQualificationError(error: unknown): AppError | null {
  if (error instanceof AiQualificationValidationError) {
    return new AppError(
      error.message,
      422,
      'AI_QUALIFICATION_INVALID',
      error.issues
    );
  }

  if (error instanceof AiQualificationGenerationError) {
    return new AppError(error.message, 502, 'AI_QUALIFICATION_FAILED');
  }

  return null;
}

/**
 * POST /api/v1/leads/:id/qualify
 *
 * Synchronously re-runs AI qualification against the stored public evidence and
 * recalculates the deterministic lead score in the same request. Phase 6 will
 * move the same work behind a background queue and return 202.
 */
export async function qualifyLead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { id } = leadIdParamSchema.parse(req.params);
    const input = qualifyLeadBodySchema.parse(req.body ?? {});

    const lead = await prisma.lead.findUnique({
      where: { id },
      include: {
        contacts: true,
        sources: true,
        aiQualification: true,
      },
    });

    if (!lead) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    const outreachLanguage = await resolveOutreachLanguage(
      input.outreachLanguage,
      lead.aiQualification
    );
    const now = new Date();
    const leadContext = buildQualificationLeadContext(lead);

    const qualificationService = new AiLeadQualificationService();
    const outcome = await qualificationService.qualifyLead({
      leadId: lead.id,
      lead: leadContext,
      outreachLanguage,
      now,
      force: input.force,
    });

    const scoringService = new ScoringService();
    const score = await scoringService.scoreLead({
      leadId: lead.id,
      hasActiveFacebook: lead.hasActiveFacebook,
      websiteStatus: lead.websiteStatus as WebsiteStatus,
      hasPublicPhone: hasValidPublicPhone(lead),
      hasPublicEmail: hasValidContactType(lead.contacts, [ContactType.EMAIL]),
      aiQualification: {
        hasProductShowcase: outcome.qualification.hasProductShowcase,
        productEvidenceSnippet: outcome.qualification.productEvidenceSnippet,
        hasOnlineOrdering: outcome.qualification.hasOnlineOrdering,
        orderingEvidenceSnippet: outcome.qualification.orderingEvidenceSnippet,
      },
      now,
    });

    if (!outcome.skipped) {
      const actor = req.user?.id
        ? await prisma.user.findUnique({
            where: { id: req.user.id },
            select: { id: true },
          })
        : null;

      await prisma.activityLog.create({
        data: {
          userId: actor?.id ?? null,
          action: 'LEAD_QUALIFIED',
          entityType: 'LEAD',
          entityId: lead.id,
          metadata: {
            totalScore: score.totalScore,
            outreachLanguage,
            evidenceHash: outcome.evidenceHash,
          },
          ipAddress: req.ip ?? null,
        },
      });
    }

    const refreshed = await prisma.lead.findUnique({
      where: { id: lead.id },
      include: {
        contacts: { orderBy: { extractedAt: 'desc' } },
        sources: { orderBy: { collectedAt: 'desc' } },
        scoreBreakdown: true,
        aiQualification: true,
      },
    });

    res.status(200).json({
      success: true,
      data: {
        lead: refreshed,
        qualification: outcome.qualification,
        scoreBreakdown: score,
        skipped: outcome.skipped,
        evidenceHash: outcome.evidenceHash,
      },
    });
  } catch (error) {
    const mapped = mapQualificationError(error);

    if (mapped) {
      next(mapped);
      return;
    }

    next(error);
  }
}
