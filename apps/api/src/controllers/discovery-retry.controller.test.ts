import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { Role } from '@dokanmela/shared';
import { authUserLookupMock } from '../test/mock-auth.js';

const mocks = vi.hoisted(() => ({
  enqueueDiscoveryJob: vi.fn(),
  enqueueQualificationJob: vi.fn(),
  findSearchJob: vi.fn(),
  updateSearchJob: vi.fn(),
  createJobRun: vi.fn(),
  updateJobRun: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@dokanmela/db', () => ({
  JobStatus: {
    PENDING: 'PENDING',
    ACTIVE: 'ACTIVE',
    COMPLETED: 'COMPLETED',
    FAILED: 'FAILED',
    CANCELLED: 'CANCELLED',
  },
  JobStage: {
    QUEUED: 'QUEUED',
    DISCOVERING: 'DISCOVERING',
    VERIFYING: 'VERIFYING',
    EXTRACTING: 'EXTRACTING',
    QUALIFYING: 'QUALIFYING',
    EXPORTING: 'EXPORTING',
    DONE: 'DONE',
  },
  JobType: {
    DISCOVER_BUSINESSES: 'DISCOVER_BUSINESSES',
    SEARCH_FACEBOOK_PAGES: 'SEARCH_FACEBOOK_PAGES',
    CHECK_WEBSITES: 'CHECK_WEBSITES',
    EXTRACT_CONTACTS: 'EXTRACT_CONTACTS',
    QUALIFY_LEADS: 'QUALIFY_LEADS',
    EXPORT_TO_GOOGLE_SHEETS: 'EXPORT_TO_GOOGLE_SHEETS',
  },
  prisma: {
    $transaction: mocks.transaction,
    user: {
      findUnique: authUserLookupMock(),
    },
    searchJob: {
      findFirst: mocks.findSearchJob,
      findUnique: mocks.findSearchJob,
      update: mocks.updateSearchJob,
    },
    jobRun: {
      create: mocks.createJobRun,
      update: mocks.updateJobRun,
    },
  },
}));

vi.mock('../queues/index.js', () => ({
  buildDiscoveryDeterministicJobId: (
    searchJobId: string,
    runNumber?: number
  ) =>
    runNumber && runNumber > 1
      ? `discover:${searchJobId}:run-${runNumber}`
      : `discover:${searchJobId}`,
  enqueueDiscoveryJob: mocks.enqueueDiscoveryJob,
  enqueueQualificationJob: mocks.enqueueQualificationJob,
}));

import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';

const SEARCH_JOB_ID = 'a1111111-1111-4111-8111-111111111111';
const INITIAL_RUN_ID = `discover:${SEARCH_JOB_ID}`;
const RETRY_RUN_ID = `discover:${SEARCH_JOB_ID}:run-2`;

function makeFailedJob(overrides: Record<string, unknown> = {}) {
  return {
    id: SEARCH_JOB_ID,
    status: 'FAILED',
    stage: 'VERIFYING',
    category: 'Clothing',
    location: 'Dhaka',
    keywords: ['boutique'],
    leadLimit: 50,
    requireFacebook: true,
    requirePhone: false,
    noWebsiteOnly: true,
    includeUnknownWebsite: false,
    progress: 45,
    totalFound: 8,
    qualifiedCount: 0,
    errorMessage: 'Upstream Places error',
    startedAt: new Date('2026-12-13T10:00:00.000Z'),
    completedAt: new Date('2026-12-13T10:01:00.000Z'),
    createdById: 'member-1',
    jobRuns: [{ id: 'run-1', bullmqJobId: INITIAL_RUN_ID }],
    ...overrides,
  };
}

function authCookie(role: Role = Role.MEMBER): string {
  const token = signAuthToken({
    id: role === Role.ADMIN ? 'admin-1' : 'member-1',
    email:
      role === Role.ADMIN ? 'admin@dokanmela.local' : 'member@dokanmela.local',
    name: role === Role.ADMIN ? 'Admin' : 'Member',
    role,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe('POST /api/v1/discovery/jobs/:id/retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.transaction.mockImplementation(
      async (operations: Promise<unknown>[]) => Promise.all(operations)
    );
    mocks.findSearchJob.mockResolvedValue(makeFailedJob());
    mocks.updateSearchJob.mockResolvedValue({
      ...makeFailedJob(),
      status: 'PENDING',
      stage: 'QUEUED',
      progress: 0,
      errorMessage: null,
      startedAt: null,
      completedAt: null,
    });
    mocks.createJobRun.mockResolvedValue({
      id: 'run-2',
      searchJobId: SEARCH_JOB_ID,
      jobType: 'DISCOVER_BUSINESSES',
      bullmqJobId: RETRY_RUN_ID,
      status: 'PENDING',
      attempts: 0,
    });
    mocks.updateJobRun.mockResolvedValue({
      id: 'run-2',
      status: 'FAILED',
    });
    mocks.enqueueDiscoveryJob.mockResolvedValue({
      jobId: `discover-${SEARCH_JOB_ID}-run-2`,
      deterministicJobId: RETRY_RUN_ID,
      status: 'QUEUED',
    });
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(createApp()).post(
      `/api/v1/discovery/jobs/${SEARCH_JOB_ID}/retry`
    );

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(mocks.enqueueDiscoveryJob).not.toHaveBeenCalled();
  });

  it('rejects invalid UUID params with 400', async () => {
    const res = await request(createApp())
      .post('/api/v1/discovery/jobs/not-a-uuid/retry')
      .set('Cookie', authCookie());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 when the search job does not exist', async () => {
    mocks.findSearchJob.mockResolvedValue(null);

    const res = await request(createApp())
      .post(`/api/v1/discovery/jobs/${SEARCH_JOB_ID}/retry`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('SEARCH_JOB_NOT_FOUND');
  });

  it.each(['PENDING', 'ACTIVE', 'COMPLETED'])(
    'rejects retrying a %s job with 409 JOB_NOT_RETRYABLE',
    async status => {
      mocks.findSearchJob.mockResolvedValue(makeFailedJob({ status }));

      const res = await request(createApp())
        .post(`/api/v1/discovery/jobs/${SEARCH_JOB_ID}/retry`)
        .set('Cookie', authCookie());

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('JOB_NOT_RETRYABLE');
      expect(mocks.enqueueDiscoveryJob).not.toHaveBeenCalled();
    }
  );

  it('resets a failed job to QUEUED, creates a new JobRun, and enqueues retry for MEMBER', async () => {
    const res = await request(createApp())
      .post(`/api/v1/discovery/jobs/${SEARCH_JOB_ID}/retry`)
      .set('Cookie', authCookie(Role.MEMBER));

    expect(res.status).toBe(202);
    expect(res.body).toMatchObject({
      success: true,
      data: {
        job: {
          id: SEARCH_JOB_ID,
          status: 'PENDING',
          stage: 'QUEUED',
          progress: 0,
          errorMessage: null,
        },
        jobRun: {
          id: 'run-2',
          bullmqJobId: RETRY_RUN_ID,
          status: 'PENDING',
          attempts: 0,
        },
        enqueued: {
          jobId: `discover-${SEARCH_JOB_ID}-run-2`,
          status: 'QUEUED',
        },
      },
    });

    expect(mocks.updateSearchJob).toHaveBeenCalledWith({
      where: { id: SEARCH_JOB_ID },
      data: {
        status: 'PENDING',
        stage: 'QUEUED',
        progress: 0,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
      },
    });

    expect(mocks.createJobRun).toHaveBeenCalledWith({
      data: {
        searchJobId: SEARCH_JOB_ID,
        jobType: 'DISCOVER_BUSINESSES',
        bullmqJobId: RETRY_RUN_ID,
        status: 'PENDING',
        attempts: 0,
      },
    });

    expect(mocks.enqueueDiscoveryJob).toHaveBeenCalledWith({
      searchJobId: SEARCH_JOB_ID,
      bullmqJobId: RETRY_RUN_ID,
    });
  });

  it('increments run suffix cleanly across multiple retries and allows ADMIN', async () => {
    mocks.findSearchJob.mockResolvedValue(
      makeFailedJob({
        jobRuns: [
          { id: 'run-1', bullmqJobId: INITIAL_RUN_ID },
          { id: 'run-2', bullmqJobId: RETRY_RUN_ID },
        ],
      })
    );

    const thirdRunId = `discover:${SEARCH_JOB_ID}:run-3`;
    mocks.createJobRun.mockResolvedValue({
      id: 'run-3',
      searchJobId: SEARCH_JOB_ID,
      bullmqJobId: thirdRunId,
      status: 'PENDING',
      attempts: 0,
    });
    mocks.enqueueDiscoveryJob.mockResolvedValue({
      jobId: `discover-${SEARCH_JOB_ID}-run-3`,
      deterministicJobId: thirdRunId,
      status: 'QUEUED',
    });

    const res = await request(createApp())
      .post(`/api/v1/discovery/jobs/${SEARCH_JOB_ID}/retry`)
      .set('Cookie', authCookie(Role.ADMIN));

    expect(res.status).toBe(202);
    expect(mocks.createJobRun).toHaveBeenCalledWith({
      data: expect.objectContaining({
        bullmqJobId: thirdRunId,
      }),
    });
    expect(mocks.enqueueDiscoveryJob).toHaveBeenCalledWith({
      searchJobId: SEARCH_JOB_ID,
      bullmqJobId: thirdRunId,
    });
  });

  it('marks the retried job and new run failed when the queue is unavailable', async () => {
    mocks.enqueueDiscoveryJob.mockRejectedValue(
      new Error('Redis connection refused')
    );

    const res = await request(createApp())
      .post(`/api/v1/discovery/jobs/${SEARCH_JOB_ID}/retry`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('QUEUE_UNAVAILABLE');
    expect(mocks.updateJobRun).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          searchJobId_bullmqJobId: {
            searchJobId: SEARCH_JOB_ID,
            bullmqJobId: RETRY_RUN_ID,
          },
        },
        data: expect.objectContaining({
          status: 'FAILED',
          errorMessage: 'Redis connection refused',
        }),
      })
    );
  });
});
