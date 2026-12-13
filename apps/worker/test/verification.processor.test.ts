import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  JobStatus,
  JobType,
  WebsiteStatus,
  type PrismaClient,
} from '@dokanmela/db';
import { WebsiteStatus as SharedWebsiteStatus } from '@dokanmela/shared';
import {
  VERIFICATION_EVIDENCE_PROVIDER,
  VerificationProcessor,
} from '../src/processors/verification.processor.js';
import { JobRunService } from '../src/services/job-run.service.js';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const LEAD_ID = 'lead-1';
const SEARCH_JOB_ID = 'search-job-1';

function makeLead(overrides: Record<string, unknown> = {}) {
  return {
    id: LEAD_ID,
    businessName: 'Rongdhonu Boutique',
    normalizedName: 'rongdhonu boutique',
    category: 'Clothing',
    location: 'Dhaka',
    city: 'Dhaka',
    websiteUrl: 'https://rongdhonu.example',
    normalizedDomain: null,
    websiteStatus: WebsiteStatus.UNKNOWN,
    websiteCheckedAt: null,
    ...overrides,
  };
}

function makeWebsiteResult(overrides: Record<string, unknown> = {}) {
  return {
    businessName: 'Rongdhonu Boutique',
    status: SharedWebsiteStatus.HAS_WEBSITE,
    reason: 'VERIFIED_BRANDED_SITE' as const,
    websiteUrl: 'https://rongdhonu.example',
    normalizedDomain: 'rongdhonu.example',
    checkedAt: NOW,
    evidenceSnippet: 'Rongdhonu Boutique — official storefront',
    evidenceUrl: 'https://rongdhonu.example',
    candidates: [
      {
        candidateUrl: 'https://rongdhonu.example',
        category: 'CUSTOM' as const,
        platform: null,
        profileIdentifier: null,
        status: SharedWebsiteStatus.HAS_WEBSITE,
        reason: 'VERIFIED_BRANDED_SITE' as const,
        finalUrl: 'https://rongdhonu.example',
        normalizedDomain: 'rongdhonu.example',
        httpStatus: 200,
        contentType: 'text/html',
        title: 'Rongdhonu Boutique',
        snippet: 'Rongdhonu Boutique — official storefront',
        matchedBusinessTokens: ['rongdhonu'],
        missingBusinessTokens: [],
        redirects: 0,
        durationMs: 120,
        checkedAt: NOW,
        error: null,
      },
    ],
    ...overrides,
  };
}

function createMockVerificationPrisma(
  options: {
    lead?: Record<string, unknown>;
    leadUpdate?: ReturnType<typeof vi.fn>;
    searchJobLead?: Record<string, unknown> | null;
  } = {}
) {
  const lead = options.lead ?? makeLead();
  const leadUpdate =
    options.leadUpdate ??
    vi.fn(async (args: { where: { id: string }; data: unknown }) => ({
      ...lead,
      ...(args.data as Record<string, unknown>),
    }));

  const client = {
    lead: {
      findUnique: vi.fn(async () => lead),
      update: leadUpdate,
    },
    leadSource: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'source-1',
        ...args.data,
      })),
    },
    searchJobLead: {
      findFirst: vi.fn(async () =>
        options.searchJobLead === undefined
          ? { searchJobId: SEARCH_JOB_ID }
          : options.searchJobLead
      ),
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

  return { client, lead, leadUpdate };
}

describe('VerificationProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('verifies a website, persists the status, and records DIRECT_PROBE evidence', async () => {
    const { client, leadUpdate } = createMockVerificationPrisma();
    const check = vi.fn(async () => makeWebsiteResult());
    const websiteChecker = { check };

    const processor = new VerificationProcessor({
      client,
      websiteChecker,
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process(
      { leadId: LEAD_ID, searchJobId: SEARCH_JOB_ID },
      { attemptNumber: 1, now: NOW }
    );

    expect(check).toHaveBeenCalledWith({
      businessName: 'Rongdhonu Boutique',
      candidateUrl: 'https://rongdhonu.example',
      now: NOW,
    });

    expect(leadUpdate).toHaveBeenCalledWith({
      where: { id: LEAD_ID },
      data: {
        websiteStatus: WebsiteStatus.HAS_WEBSITE,
        websiteCheckedAt: NOW,
        websiteUrl: 'https://rongdhonu.example',
        normalizedDomain: 'rongdhonu.example',
      },
    });

    expect(client.leadSource.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          leadId: LEAD_ID,
          provider: VERIFICATION_EVIDENCE_PROVIDER,
          sourceUrl: 'https://rongdhonu.example',
          collectedAt: NOW,
          metadata: expect.objectContaining({
            status: SharedWebsiteStatus.HAS_WEBSITE,
            reason: 'VERIFIED_BRANDED_SITE',
            candidateCount: 1,
          }),
        }),
      })
    );

    expect(client.jobRun.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          searchJobId: SEARCH_JOB_ID,
          jobType: JobType.CHECK_WEBSITES,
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
      websiteStatus: WebsiteStatus.HAS_WEBSITE,
      reason: 'VERIFIED_BRANDED_SITE',
      websiteUrl: 'https://rongdhonu.example',
      normalizedDomain: 'rongdhonu.example',
      evidenceRecorded: true,
    });
  });

  it('derives the search job from the lead link when the payload omits it', async () => {
    const { client } = createMockVerificationPrisma();
    const processor = new VerificationProcessor({
      client,
      websiteChecker: { check: vi.fn(async () => makeWebsiteResult()) },
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process({ leadId: LEAD_ID }, { now: NOW });

    expect(client.searchJobLead.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { leadId: LEAD_ID } })
    );
    expect(result.searchJobId).toBe(SEARCH_JOB_ID);
  });

  it('retries without normalizedDomain when another lead already owns the domain', async () => {
    const duplicateError = Object.assign(new Error('Unique constraint'), {
      code: 'P2002',
    });
    const leadUpdate = vi
      .fn()
      .mockRejectedValueOnce(duplicateError)
      .mockResolvedValueOnce({ id: LEAD_ID });
    const { client } = createMockVerificationPrisma({ leadUpdate });

    const processor = new VerificationProcessor({
      client,
      websiteChecker: { check: vi.fn(async () => makeWebsiteResult()) },
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process(
      { leadId: LEAD_ID, searchJobId: SEARCH_JOB_ID },
      { now: NOW }
    );

    expect(leadUpdate).toHaveBeenCalledTimes(2);
    expect(leadUpdate.mock.calls[1][0].data).not.toHaveProperty(
      'normalizedDomain'
    );
    expect(leadUpdate.mock.calls[1][0].data).toMatchObject({
      websiteStatus: WebsiteStatus.HAS_WEBSITE,
      websiteUrl: 'https://rongdhonu.example',
    });
    expect(result.websiteStatus).toBe(WebsiteStatus.HAS_WEBSITE);
  });

  it('preserves the candidate URL and marks the JobRun as FAILED when the probe fails', async () => {
    const { client } = createMockVerificationPrisma();
    const processor = new VerificationProcessor({
      client,
      websiteChecker: {
        check: vi.fn(async () => {
          throw new Error('Probe timeout');
        }),
      },
      jobRunService: new JobRunService(client),
    });

    await expect(
      processor.process(
        { leadId: LEAD_ID, searchJobId: SEARCH_JOB_ID },
        { now: NOW }
      )
    ).rejects.toThrow('Probe timeout');

    expect(client.lead.update).not.toHaveBeenCalled();
    expect(client.leadSource.create).not.toHaveBeenCalled();
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: JobStatus.FAILED,
          errorMessage: 'Probe timeout',
        }),
      })
    );
  });

  it('keeps the candidate website URL when no branded site is verified', async () => {
    const { client, leadUpdate } = createMockVerificationPrisma();
    const processor = new VerificationProcessor({
      client,
      websiteChecker: {
        check: vi.fn(async () =>
          makeWebsiteResult({
            status: SharedWebsiteStatus.UNKNOWN,
            reason: 'TIMEOUT' as const,
            websiteUrl: null,
            normalizedDomain: null,
            evidenceUrl: 'https://rongdhonu.example',
            candidates: [],
          })
        ),
      },
      jobRunService: new JobRunService(client),
    });

    const result = await processor.process(
      { leadId: LEAD_ID, searchJobId: SEARCH_JOB_ID },
      { now: NOW }
    );

    expect(leadUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          websiteStatus: WebsiteStatus.UNKNOWN,
          websiteUrl: 'https://rongdhonu.example',
          normalizedDomain: null,
        }),
      })
    );
    expect(result.websiteUrl).toBe('https://rongdhonu.example');
  });
});
