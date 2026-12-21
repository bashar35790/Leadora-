import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  JobStage,
  JobStatus,
  JobType,
  WebsiteStatus,
  type PrismaClient,
} from '@dokanmela/db';
import { MockDiscoveryProvider } from '@dokanmela/core';
import { DiscoveryProcessor } from '../src/processors/discovery.processor.js';
import { JobRunService } from '../src/services/job-run.service.js';

const NOW = new Date('2026-12-13T11:00:00.000Z');
const SEARCH_JOB_ID = 'search-job-1';

function makeSearchJob(overrides: Record<string, unknown> = {}) {
  return {
    id: SEARCH_JOB_ID,
    status: JobStatus.PENDING,
    stage: JobStage.QUEUED,
    category: 'Clothing',
    location: 'Dhaka',
    keywords: ['boutique'],
    leadLimit: 5,
    requireFacebook: true,
    requirePhone: false,
    noWebsiteOnly: true,
    includeUnknownWebsite: false,
    progress: 0,
    totalFound: 0,
    qualifiedCount: 0,
    errorMessage: null,
    startedAt: null,
    completedAt: null,
    createdById: 'user-1',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function createMockDiscoveryPrisma(searchJob = makeSearchJob()) {
  const stageUpdates: Array<{
    status?: JobStatus;
    stage?: JobStage;
    progress?: number;
  }> = [];
  let leadCounter = 0;

  const client = {
    searchJob: {
      findUnique: vi.fn(async () => searchJob),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => {
        stageUpdates.push({
          status: args.data.status as JobStatus | undefined,
          stage: args.data.stage as JobStage | undefined,
          progress: args.data.progress as number | undefined,
        });
        return { ...searchJob, ...args.data };
      }),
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
    lead: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        leadCounter += 1;
        return {
          id: `lead-${leadCounter}`,
          websiteStatus: WebsiteStatus.UNKNOWN,
          totalScore: 0,
          ...args.data,
        };
      }),
      update: vi.fn(
        async (args: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => ({
          id: args.where.id,
          ...args.data,
        })
      ),
    },
    leadSource: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => [
        {
          id: 'src-1',
          provider: 'META_GRAPH',
          metadata: {
            about:
              'New Eid sharee and panjabi collection. Order via inbox with cash on delivery.',
          },
        },
      ]),
      create: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'src-1',
        ...args.data,
      })),
      update: vi.fn(
        async (args: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => ({
          id: args.where.id,
          ...args.data,
        })
      ),
    },
    searchJobLead: {
      upsert: vi.fn(async (args: { create: Record<string, unknown> }) => ({
        id: 'sjl-1',
        ...args.create,
      })),
    },
    leadContact: {
      upsert: vi.fn(async (args: { create: Record<string, unknown> }) => ({
        id: 'contact-1',
        ...args.create,
      })),
      findMany: vi.fn(async () => []),
      findFirst: vi.fn(async () => null),
    },
    appSetting: {
      findUnique: vi.fn(async () => ({ value: 'bn' })),
    },
    aiQualification: {
      findUnique: vi.fn(async () => null),
      upsert: vi.fn(async (args: { create: Record<string, unknown> }) => ({
        id: 'qual-1',
        ...args.create,
      })),
    },
  } as unknown as PrismaClient;

  return { client, stageUpdates };
}

describe('DiscoveryProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('executes full discovery pipeline and advances SearchJob through all stages to DONE', async () => {
    const { client, stageUpdates } = createMockDiscoveryPrisma();
    const reportedProgress: number[] = [];

    const mockWebsiteChecker = {
      check: vi.fn(
        async ({
          businessName,
          websiteUrl,
        }: {
          businessName: string;
          websiteUrl?: string | null;
        }) => ({
          businessName,
          status: websiteUrl
            ? WebsiteStatus.HAS_WEBSITE
            : WebsiteStatus.NO_WEBSITE_FOUND,
          reason: 'NO_CANDIDATE' as const,
          websiteUrl: null,
          normalizedDomain: null,
          checkedAt: NOW,
          evidenceSnippet: 'No website found',
          evidenceUrl: null,
          candidates: [],
        })
      ),
    };

    const processor = new DiscoveryProcessor({
      client,
      discoveryProvider: new MockDiscoveryProvider(),
      websiteChecker: mockWebsiteChecker,
      jobRunService: new JobRunService(client),
      env: {
        GEMINI_MODEL: 'gemini-2.5-flash',
        USE_MOCK_PROVIDERS: 'true',
      },
    });

    const result = await processor.process(
      { searchJobId: SEARCH_JOB_ID },
      {
        attemptNumber: 1,
        now: NOW,
        reportProgress: progress => {
          reportedProgress.push(progress);
        },
      }
    );

    expect(result.searchJobId).toBe(SEARCH_JOB_ID);
    expect(result.totalFound).toBeGreaterThan(0);
    expect(result.qualifiedCount).toBe(result.totalFound);
    expect(result.stage).toBe(JobStage.DONE);

    const stagesSeen = stageUpdates.map(item => item.stage);
    expect(stagesSeen).toEqual([
      JobStage.DISCOVERING,
      JobStage.DISCOVERING,
      JobStage.VERIFYING,
      JobStage.VERIFYING,
      JobStage.EXTRACTING,
      JobStage.EXTRACTING,
      JobStage.QUALIFYING,
      JobStage.QUALIFYING,
      JobStage.DONE,
    ]);

    expect(reportedProgress).toEqual([10, 35, 45, 60, 65, 75, 80, 95, 100]);
    expect(stageUpdates[stageUpdates.length - 1]).toEqual({
      status: JobStatus.COMPLETED,
      stage: JobStage.DONE,
      progress: 100,
    });

    expect(client.jobRun.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          searchJobId: SEARCH_JOB_ID,
          jobType: JobType.DISCOVER_BUSINESSES,
          bullmqJobId: `discover:${SEARCH_JOB_ID}`,
          status: JobStatus.ACTIVE,
        }),
      })
    );
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: JobStatus.COMPLETED,
        }),
      })
    );
    expect(client.lead.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          createdById: 'user-1',
        }),
      })
    );
  });

  it('marks SearchJob and JobRun as FAILED while preserving the stage where failure occurred', async () => {
    const { client, stageUpdates } = createMockDiscoveryPrisma();

    const failingProvider = {
      name: 'FAILING_DISCOVERY',
      search: vi.fn(async () => {
        throw new Error('Places quota exceeded');
      }),
    };

    const processor = new DiscoveryProcessor({
      client,
      discoveryProvider: failingProvider,
      jobRunService: new JobRunService(client),
      env: {
        GEMINI_MODEL: 'gemini-2.5-flash',
        USE_MOCK_PROVIDERS: 'true',
      },
    });

    await expect(
      processor.process({ searchJobId: SEARCH_JOB_ID }, { now: NOW })
    ).rejects.toThrow('Places quota exceeded');

    expect(stageUpdates[stageUpdates.length - 1]).toMatchObject({
      status: JobStatus.FAILED,
      stage: JobStage.DISCOVERING,
    });
    expect(client.jobRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: JobStatus.FAILED,
          errorMessage: 'Places quota exceeded',
        }),
      })
    );
  });
});
