import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import { JobStatus, JobType } from '@dokanmela/shared';
import {
  buildBrowserInspectJobId,
  buildDiscoveryJobId,
  buildExportJobId,
  buildQualificationJobId,
  buildVerificationJobId,
  getTimestampMinuteBucket,
  toBullMqSafeJobId,
} from '../src/utils/job-id.js';
import { JobRunService } from '../src/services/job-run.service.js';

const NOW = new Date('2026-12-13T10:15:30.000Z');

function createMockJobRunPrisma() {
  const upsert = vi.fn(
    async (args: { create?: unknown; update?: unknown }) => ({
      id: 'run-1',
      ...(args.create as Record<string, unknown>),
    })
  );
  const update = vi.fn(async (args: { data: unknown }) => ({
    id: 'run-1',
    ...(args.data as Record<string, unknown>),
  }));

  return {
    client: {
      jobRun: {
        upsert,
        update,
      },
    } as unknown as PrismaClient,
    upsert,
    update,
  };
}

describe('Deterministic Job ID Generator', () => {
  it('formats deterministic IDs across discovery, verify, qualify, export, and browser queues', () => {
    expect(buildDiscoveryJobId('job-123')).toBe('discover:job-123');
    expect(buildDiscoveryJobId('job-123', 1)).toBe('discover:job-123');
    expect(buildDiscoveryJobId('job-123', 2)).toBe('discover:job-123:run-2');

    const minute = getTimestampMinuteBucket(NOW);
    expect(buildVerificationJobId('lead-1', NOW)).toBe(
      `verify:lead-1:${minute}`
    );
    expect(buildQualificationJobId('lead-1')).toBe('qualify:lead-1');
    expect(buildQualificationJobId('lead-1', 3)).toBe('qualify:lead-1:run-3');
    expect(buildExportJobId('exp-1')).toBe('export:exp-1');
    expect(buildBrowserInspectJobId('lead-1', NOW)).toBe(
      `browser:lead-1:${minute}`
    );
  });

  it('produces BullMQ-safe queue IDs free of colon conflicts', () => {
    expect(toBullMqSafeJobId('discover:job-123')).toBe('discover-job-123');
    expect(toBullMqSafeJobId('verify:lead-1:29952615')).toBe(
      'verify-lead-1-29952615'
    );
  });

  it('rejects blank identifiers and invalid run numbers', () => {
    expect(() => buildDiscoveryJobId('   ')).toThrow(/searchJobId is required/);
    expect(() => buildDiscoveryJobId('job-1', 0)).toThrow(
      /runNumber must be a positive integer/
    );
    expect(() => buildVerificationJobId('lead-1', new Date('bad'))).toThrow(
      /valid Date/
    );
  });
});

describe('JobRunService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates pending JobRun entries and tracks active -> completed transitions', async () => {
    const { client, upsert, update } = createMockJobRunPrisma();
    const service = new JobRunService(client);
    const bullmqJobId = buildDiscoveryJobId('search-1');

    await service.ensurePendingRun({
      searchJobId: 'search-1',
      jobType: JobType.DISCOVER_BUSINESSES,
      bullmqJobId,
    });

    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          searchJobId_bullmqJobId: {
            searchJobId: 'search-1',
            bullmqJobId: 'discover:search-1',
          },
        },
        create: expect.objectContaining({
          status: JobStatus.PENDING,
          attempts: 0,
        }),
      })
    );

    const output = await service.trackExecution(
      {
        searchJobId: 'search-1',
        jobType: JobType.DISCOVER_BUSINESSES,
        bullmqJobId,
        attemptNumber: 1,
      },
      async () => ({ found: 12 })
    );

    expect(output).toEqual({ found: 12 });
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: JobStatus.COMPLETED,
          errorMessage: null,
          errorStack: null,
        }),
      })
    );
  });

  it('records errorMessage, errorStack, and FAILED status when job execution throws', async () => {
    const { client, update } = createMockJobRunPrisma();
    const service = new JobRunService(client);
    const bullmqJobId = buildDiscoveryJobId('search-2');

    await expect(
      service.trackExecution(
        {
          searchJobId: 'search-2',
          jobType: JobType.DISCOVER_BUSINESSES,
          bullmqJobId,
          attemptNumber: 2,
        },
        async () => {
          throw new Error('Upstream Places timeout');
        }
      )
    ).rejects.toThrow('Upstream Places timeout');

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: JobStatus.FAILED,
          errorMessage: 'Upstream Places timeout',
          errorStack: expect.stringContaining('Upstream Places timeout'),
        }),
      })
    );
  });

  it('marks cancelled runs with CANCELLED status', async () => {
    const { client, update } = createMockJobRunPrisma();
    const service = new JobRunService(client);

    await service.markCancelled({
      searchJobId: 'search-3',
      bullmqJobId: 'discover:search-3',
      now: NOW,
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: JobStatus.CANCELLED,
          finishedAt: NOW,
        },
      })
    );
  });
});
