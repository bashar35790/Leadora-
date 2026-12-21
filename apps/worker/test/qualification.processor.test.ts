import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  JobStatus,
  JobType,
  WebsiteStatus,
  type PrismaClient,
} from '@dokanmela/db';
import { WebsiteStatus as SharedWebsiteStatus } from '@dokanmela/shared';
import type { AiLeadQualificationService } from '@dokanmela/core';
import { QualificationProcessor } from '../src/processors/qualification.processor.js';
import { JobRunService } from '../src/services/job-run.service.js';

const NOW = new Date('2026-12-13T13:00:00.000Z');
const LEAD_ID = 'lead-1';
const SEARCH_JOB_ID = 'search-job-1';
const EVIDENCE_HASH = 'a'.repeat(64);

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: LEAD_ID,
    businessName: 'Rongdhonu Boutique',
    normalizedName: 'rongdhonu boutique',
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    city: 'Dhaka',
    facebookUrl: 'https://facebook.com/rongdhonu',
    websiteUrl: null,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    hasActiveFacebook: true,
    normalizedPhone: '+8801799000111',
    totalScore: 0,
    contacts: [
      {
        id: 'contact-1',
        leadId: LEAD_ID,
        type: 'PHONE',
        value: '+8801799000111',
        verificationStatus: 'VERIFIED',
        sourceUrl: 'https://facebook.com/rongdhonu',
        extractedAt: NOW,
      },
      {
        id: 'contact-2',
        leadId: LEAD_ID,
        type: 'EMAIL',
        value: 'hello@rongdhonu.test',
        verificationStatus: 'VERIFIED',
        sourceUrl: 'https://facebook.com/rongdhonu',
        extractedAt: NOW,
      },
    ],
    sources: [
      {
        id: 'source-1',
        leadId: LEAD_ID,
        provider: 'META_GRAPH',
        externalId: 'page-1',
        sourceUrl: 'https://facebook.com/rongdhonu',
        metadata: {
          pageName: 'Rongdhonu Boutique',
          about:
            'Eid collection of panjabi and sharee. Order via inbox with cash on delivery.',
        },
        collectedAt: NOW,
      },
    ],
    aiQualification: null,
    ...overrides,
  };
}

function makeQualificationOutcome(overrides: Record<string, unknown> = {}) {
  return {
    qualification: {
      id: 'qual-1',
      leadId: LEAD_ID,
      businessSummary: 'Rongdhonu Boutique sells traditional apparel.',
      identifiedProducts: ['Panjabi', 'Sharee'],
      hasProductShowcase: true,
      productEvidenceSnippet: 'Eid collection of panjabi and sharee.',
      productEvidenceUrl: 'https://facebook.com/rongdhonu',
      hasOnlineOrdering: true,
      orderingEvidenceSnippet: 'Order via inbox with cash on delivery.',
      orderingEvidenceUrl: 'https://facebook.com/rongdhonu',
      dokanMelaFitPitch: 'Launch a branded storefront.',
      recommendedOutreach: 'Hello Rongdhonu Boutique!',
      outreachLanguage: 'bn',
      evidenceHash: EVIDENCE_HASH,
      qualifiedAt: NOW,
    },
    skipped: false,
    evidenceHash: EVIDENCE_HASH,
    ...overrides,
  };
}

function createMockQualificationPrisma(
  options: {
    lead?: Record<string, unknown> | null;
    searchJobLead?: Record<string, unknown> | null;
    settingValue?: string;
    actor?: Record<string, unknown> | null;
  } = {}
) {
  const lead = options.lead === undefined ? makeLead() : options.lead;

  const client = {
    lead: {
      findUnique: vi.fn(async () => lead),
    },
    appSetting: {
      findUnique: vi.fn(async () => ({
        value: options.settingValue ?? 'bn',
      })),
    },
    searchJobLead: {
      findFirst: vi.fn(async () =>
        options.searchJobLead === undefined
          ? { searchJobId: SEARCH_JOB_ID }
          : options.searchJobLead
      ),
    },
    user: {
      findUnique: vi.fn(async () =>
        options.actor === undefined ? { id: 'member-1' } : options.actor
      ),
    },
    activityLog: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'activity-1',
        ...args.data,
      })),
    },
    jobRun: {
      upsert: vi.fn(async (args: { create: unknown }) => ({
        id: 'run-1',
        ...(args.create as Record<string, unknown>),
      })),
      update: vi.fn(async (args: { data: unknown }) => ({
        id: 'run-1',
        ...(args.data as Record<string, unknown>),
      })),
    },
  } as unknown as PrismaClient;

  return { client, lead };
}

function createMockServices(
  outcome: ReturnType<
    typeof makeQualificationOutcome
  > = makeQualificationOutcome()
) {
  const qualifyLead = vi.fn(async () => outcome);
  const scoreLead = vi.fn(async () => ({
    id: 'score-1',
    leadId: LEAD_ID,
    activeFacebookScore: 20,
    noWebsiteScore: 30,
    phoneAvailableScore: 15,
    emailAvailableScore: 15,
    productActivityScore: 10,
    onlineOrderingScore: 10,
    totalScore: 100,
    calculatedAt: NOW,
  }));

  return {
    qualificationService: {
      qualifyLead,
    } as unknown as AiLeadQualificationService,
    scoringService: { scoreLead } as never,
    qualifyLead,
    scoreLead,
  };
}

describe('QualificationProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('runs qualification and scoring, then records activity and JobRun completion', async () => {
    const { client } = createMockQualificationPrisma();
    const services = createMockServices();

    const processor = new QualificationProcessor({
      client,
      qualificationService: services.qualificationService,
      scoringService: services.scoringService,
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process(
      { leadId: LEAD_ID, requestedBy: 'member-1' },
      { attemptNumber: 1, now: NOW, ipAddress: '127.0.0.1' }
    );

    expect(services.qualifyLead).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: LEAD_ID,
        outreachLanguage: 'bn',
        force: undefined,
        hasPublicPhone: true,
        leadRecord: expect.objectContaining({
          businessName: 'Rongdhonu Boutique',
          facebookUrl: 'https://facebook.com/rongdhonu',
          websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
          contacts: expect.arrayContaining([
            expect.objectContaining({ value: '+8801799000111' }),
            expect.objectContaining({ value: 'hello@rongdhonu.test' }),
          ]),
          sources: expect.arrayContaining([
            expect.objectContaining({
              metadata: expect.objectContaining({
                about:
                  'Eid collection of panjabi and sharee. Order via inbox with cash on delivery.',
              }),
            }),
          ]),
        }),
      })
    );

    expect(services.scoreLead).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: LEAD_ID,
        hasActiveFacebook: true,
        websiteStatus: SharedWebsiteStatus.NO_WEBSITE_FOUND,
        hasPublicPhone: true,
        hasPublicEmail: true,
        aiQualification: {
          hasProductShowcase: true,
          productEvidenceSnippet: 'Eid collection of panjabi and sharee.',
          hasOnlineOrdering: true,
          orderingEvidenceSnippet: 'Order via inbox with cash on delivery.',
        },
      })
    );

    expect(client.activityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'member-1',
          action: 'LEAD_QUALIFIED',
          entityType: 'LEAD',
          entityId: LEAD_ID,
          ipAddress: '127.0.0.1',
          metadata: expect.objectContaining({
            totalScore: 100,
            outreachLanguage: 'bn',
            evidenceHash: EVIDENCE_HASH,
          }),
        }),
      })
    );

    expect(client.jobRun.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          searchJobId: SEARCH_JOB_ID,
          jobType: JobType.QUALIFY_LEADS,
          status: JobStatus.ACTIVE,
        }),
      })
    );
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: JobStatus.COMPLETED }),
      })
    );

    expect(result).toEqual({
      leadId: LEAD_ID,
      searchJobId: SEARCH_JOB_ID,
      skipped: false,
      totalScore: 100,
      evidenceHash: EVIDENCE_HASH,
      outreachLanguage: 'bn',
      qualificationStatus: 'QUALIFIED',
      providerName: null,
      modelName: null,
    });
  });

  it('honours an explicit outreach language and force flag', async () => {
    const { client } = createMockQualificationPrisma({ settingValue: 'bn' });
    const services = createMockServices(
      makeQualificationOutcome({
        qualification: {
          ...makeQualificationOutcome().qualification,
          outreachLanguage: 'en',
        },
      })
    );

    const processor = new QualificationProcessor({
      client,
      qualificationService: services.qualificationService,
      scoringService: services.scoringService,
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process(
      { leadId: LEAD_ID, outreachLanguage: 'en', force: true },
      { now: NOW }
    );

    expect(services.qualifyLead).toHaveBeenCalledWith(
      expect.objectContaining({ outreachLanguage: 'en', force: true })
    );
    expect(result.outreachLanguage).toBe('en');
  });

  it('skips the activity log when the evidence hash is unchanged', async () => {
    const { client } = createMockQualificationPrisma();
    const services = createMockServices(
      makeQualificationOutcome({ skipped: true })
    );

    const processor = new QualificationProcessor({
      client,
      qualificationService: services.qualificationService,
      scoringService: services.scoringService,
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process(
      { leadId: LEAD_ID, requestedBy: 'member-1' },
      { now: NOW }
    );

    expect(result.skipped).toBe(true);
    expect(client.activityLog.create).not.toHaveBeenCalled();
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: JobStatus.COMPLETED }),
      })
    );
  });

  it('marks the JobRun as FAILED and rethrows when qualification fails', async () => {
    const { client } = createMockQualificationPrisma();
    const qualifyLead = vi.fn(async () => {
      throw new Error('Gemini quota exceeded');
    });
    const scoreLead = vi.fn();

    const processor = new QualificationProcessor({
      client,
      qualificationService: {
        qualifyLead,
      } as unknown as AiLeadQualificationService,
      scoringService: { scoreLead } as never,
      jobRunService: new JobRunService(client),
    });

    await expect(
      processor.process({ leadId: LEAD_ID }, { now: NOW })
    ).rejects.toThrow('Gemini quota exceeded');

    expect(scoreLead).not.toHaveBeenCalled();
    expect(client.activityLog.create).not.toHaveBeenCalled();
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: JobStatus.FAILED,
          errorMessage: 'Gemini quota exceeded',
        }),
      })
    );
  });

  it('runs without JobRun tracking when the lead has no search job link', async () => {
    const { client } = createMockQualificationPrisma({ searchJobLead: null });
    const services = createMockServices();

    const processor = new QualificationProcessor({
      client,
      qualificationService: services.qualificationService,
      scoringService: services.scoringService,
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process({ leadId: LEAD_ID }, { now: NOW });

    expect(result.searchJobId).toBeNull();
    expect(client.jobRun.upsert).not.toHaveBeenCalled();
    expect(client.jobRun.update).not.toHaveBeenCalled();
  });
});
