import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { Role } from '@dokanmela/shared';
import { authUserLookupMock } from '../test/mock-auth.js';

const mocks = vi.hoisted(() => ({
  enqueueDiscoveryJob: vi.fn(),
  enqueueQualificationJob: vi.fn(),
  createSearchJob: vi.fn(),
  findSearchJob: vi.fn(),
  findSearchJobs: vi.fn(),
  countSearchJobs: vi.fn(),
  updateSearchJob: vi.fn(),
  createJobRun: vi.fn(),
  updateJobRun: vi.fn(),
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
    user: {
      findUnique: authUserLookupMock(),
    },
    searchJob: {
      create: mocks.createSearchJob,
      findFirst: mocks.findSearchJob,
      findUnique: mocks.findSearchJob,
      findMany: mocks.findSearchJobs,
      count: mocks.countSearchJobs,
      update: mocks.updateSearchJob,
    },
    jobRun: {
      create: mocks.createJobRun,
      update: mocks.updateJobRun,
    },
  },
}));

vi.mock('../queues/index.js', () => ({
  buildDiscoveryDeterministicJobId: (searchJobId: string) =>
    `discover:${searchJobId}`,
  enqueueDiscoveryJob: mocks.enqueueDiscoveryJob,
  enqueueQualificationJob: mocks.enqueueQualificationJob,
}));

import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';

const SEARCH_JOB_ID = 'a1111111-1111-4111-8111-111111111111';
const BULLMQ_JOB_ID = `discover:${SEARCH_JOB_ID}`;

const SEARCH_JOB = {
  id: SEARCH_JOB_ID,
  status: 'PENDING',
  stage: 'QUEUED',
  category: 'Clothing',
  location: 'Dhaka',
  keywords: ['boutique'],
  leadLimit: 50,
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
  createdById: 'member-1',
  createdAt: new Date('2026-12-13T14:00:00.000Z'),
  updatedAt: new Date('2026-12-13T14:00:00.000Z'),
};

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

describe('Discovery search job API', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.createSearchJob.mockResolvedValue(SEARCH_JOB);
    mocks.createJobRun.mockResolvedValue({
      id: 'run-1',
      searchJobId: SEARCH_JOB_ID,
      bullmqJobId: BULLMQ_JOB_ID,
    });
    mocks.findSearchJob.mockResolvedValue({
      ...SEARCH_JOB,
      jobRuns: [{ id: 'run-1', bullmqJobId: BULLMQ_JOB_ID }],
      createdBy: {
        id: 'member-1',
        email: 'member@dokanmela.local',
        name: 'Member',
        role: 'MEMBER',
      },
    });
    mocks.findSearchJobs.mockResolvedValue([SEARCH_JOB]);
    mocks.countSearchJobs.mockResolvedValue(1);
    mocks.updateSearchJob.mockResolvedValue({
      ...SEARCH_JOB,
      status: 'FAILED',
    });
    mocks.updateJobRun.mockResolvedValue({ id: 'run-1', status: 'FAILED' });
    mocks.enqueueDiscoveryJob.mockResolvedValue({
      jobId: BULLMQ_JOB_ID.replace(/:/g, '-'),
      deterministicJobId: BULLMQ_JOB_ID,
      status: 'QUEUED',
    });
  });

  describe('POST /api/v1/discovery/search', () => {
    it('rejects unauthenticated callers with 401', async () => {
      const res = await request(createApp())
        .post('/api/v1/discovery/search')
        .send({ category: 'Clothing', location: 'Dhaka' });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
      expect(mocks.createSearchJob).not.toHaveBeenCalled();
      expect(mocks.enqueueDiscoveryJob).not.toHaveBeenCalled();
    });

    it('rejects invalid search criteria with 400', async () => {
      const res = await request(createApp())
        .post('/api/v1/discovery/search')
        .set('Cookie', authCookie())
        .send({ category: 'x', location: '' });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(mocks.createSearchJob).not.toHaveBeenCalled();
      expect(mocks.enqueueDiscoveryJob).not.toHaveBeenCalled();
    });

    it('creates a pending search job, tracks a run, and enqueues discovery', async () => {
      const res = await request(createApp())
        .post('/api/v1/discovery/search')
        .set('Cookie', authCookie(Role.MEMBER))
        .send({
          category: 'Clothing',
          location: 'Dhaka',
          keywords: [' boutique ', 'Boutique', '', 'panjabi'],
          leadLimit: 25,
          requireFacebook: true,
          requirePhone: true,
          noWebsiteOnly: false,
          includeUnknownWebsite: true,
        });

      expect(res.status).toBe(202);
      expect(res.body).toMatchObject({
        success: true,
        data: {
          job: { id: SEARCH_JOB_ID },
          enqueued: { status: 'QUEUED' },
        },
      });

      expect(mocks.createSearchJob).toHaveBeenCalledWith({
        data: {
          category: 'Clothing',
          location: 'Dhaka',
          keywords: ['boutique', 'panjabi'],
          leadLimit: 25,
          requireFacebook: true,
          requirePhone: true,
          noWebsiteOnly: false,
          includeUnknownWebsite: true,
          createdById: 'member-1',
        },
      });

      expect(mocks.createJobRun).toHaveBeenCalledWith({
        data: {
          searchJobId: SEARCH_JOB_ID,
          jobType: 'DISCOVER_BUSINESSES',
          bullmqJobId: BULLMQ_JOB_ID,
          status: 'PENDING',
          attempts: 0,
        },
      });

      expect(mocks.enqueueDiscoveryJob).toHaveBeenCalledWith({
        searchJobId: SEARCH_JOB_ID,
        bullmqJobId: BULLMQ_JOB_ID,
      });
    });

    it('marks the search job failed when the queue is unavailable', async () => {
      mocks.enqueueDiscoveryJob.mockRejectedValue(
        new Error('Redis connection refused')
      );

      const res = await request(createApp())
        .post('/api/v1/discovery/search')
        .set('Cookie', authCookie())
        .send({ category: 'Clothing', location: 'Dhaka' });

      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('QUEUE_UNAVAILABLE');

      expect(mocks.updateSearchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: SEARCH_JOB_ID },
          data: expect.objectContaining({
            status: 'FAILED',
            stage: 'QUEUED',
            errorMessage: 'Redis connection refused',
          }),
        })
      );
      expect(mocks.updateJobRun).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            searchJobId_bullmqJobId: {
              searchJobId: SEARCH_JOB_ID,
              bullmqJobId: BULLMQ_JOB_ID,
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

  describe('GET /api/v1/discovery/jobs/:id', () => {
    it('returns progress, criteria, and recorded runs', async () => {
      const res = await request(createApp())
        .get(`/api/v1/discovery/jobs/${SEARCH_JOB_ID}`)
        .set('Cookie', authCookie(Role.ADMIN));

      expect(res.status).toBe(200);
      expect(res.body.data.job).toMatchObject({
        id: SEARCH_JOB_ID,
        status: 'PENDING',
        stage: 'QUEUED',
        progress: 0,
        totalFound: 0,
        qualifiedCount: 0,
      });
      expect(res.body.data.job.jobRuns).toHaveLength(1);

      expect(mocks.findSearchJob).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: SEARCH_JOB_ID, createdById: 'admin-1' },
          include: expect.objectContaining({
            jobRuns: { orderBy: { createdAt: 'desc' } },
          }),
        })
      );
    });

    it('returns 404 when the search job does not exist', async () => {
      mocks.findSearchJob.mockResolvedValue(null);

      const res = await request(createApp())
        .get(`/api/v1/discovery/jobs/${SEARCH_JOB_ID}`)
        .set('Cookie', authCookie());

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('SEARCH_JOB_NOT_FOUND');
    });

    it('rejects a non-UUID search job ID with 400', async () => {
      const res = await request(createApp())
        .get('/api/v1/discovery/jobs/not-a-uuid')
        .set('Cookie', authCookie());

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(mocks.findSearchJob).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/discovery/jobs', () => {
    it('returns a paginated search history', async () => {
      const res = await request(createApp())
        .get('/api/v1/discovery/jobs')
        .set('Cookie', authCookie());

      expect(res.status).toBe(200);
      expect(res.body.data.jobs).toHaveLength(1);
      expect(res.body.data.pagination).toEqual({
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
        hasNextPage: false,
        hasPrevPage: false,
      });
      expect(mocks.findSearchJobs).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 20 })
      );
    });

    it('filters by status and applies pagination', async () => {
      const res = await request(createApp())
        .get('/api/v1/discovery/jobs?status=FAILED&page=2&limit=5')
        .set('Cookie', authCookie());

      expect(res.status).toBe(200);
      expect(mocks.findSearchJobs).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { createdById: 'member-1', status: 'FAILED' },
          skip: 5,
          take: 5,
        })
      );
      expect(res.body.data.pagination).toMatchObject({
        page: 2,
        limit: 5,
        totalPages: 1,
        hasPrevPage: true,
      });
    });
  });
});
