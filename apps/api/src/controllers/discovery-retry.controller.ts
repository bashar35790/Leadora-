import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { JobStage, JobStatus, JobType, prisma } from '@dokanmela/db';
import { setAuditContext } from '../middleware/audit-logger.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  buildDiscoveryDeterministicJobId,
  enqueueDiscoveryJob,
} from '../queues/index.js';

const searchJobIdParamSchema = z.object({
  id: z.string().uuid('Search job ID must be a valid UUID'),
});

const MAX_ERROR_MESSAGE_CHARS = 2000;

function errorMessageFrom(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (message.trim() || 'Discovery retry job could not be queued').slice(
    0,
    MAX_ERROR_MESSAGE_CHARS
  );
}

function nextRetryRunNumber(existingRunCount: number): number {
  return Math.max(2, existingRunCount + 1);
}

async function markRetryEnqueueFailure(
  searchJobId: string,
  bullmqJobId: string,
  error: unknown,
  now: Date
): Promise<void> {
  const errorMessage = errorMessageFrom(error);

  await Promise.allSettled([
    prisma.searchJob.update({
      where: { id: searchJobId },
      data: {
        status: JobStatus.FAILED,
        stage: JobStage.QUEUED,
        errorMessage,
        completedAt: now,
      },
    }),
    prisma.jobRun.update({
      where: {
        searchJobId_bullmqJobId: { searchJobId, bullmqJobId },
      },
      data: {
        status: JobStatus.FAILED,
        finishedAt: now,
        errorMessage,
      },
    }),
  ]);
}

/**
 * POST /api/v1/discovery/jobs/:id/retry
 *
 * Resets a failed `SearchJob` back to `PENDING` / `QUEUED`, creates a new
 * `JobRun` attempt with a unique deterministic retry ID, and re-enqueues the
 * job on the BullMQ discovery queue. Accessible to both `MEMBER` and `ADMIN`.
 */
export async function retryDiscoverySearchJob(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const { id } = searchJobIdParamSchema.parse(req.params);

    const existingJob = await prisma.searchJob.findFirst({
      where: { id, createdById: userId },
      include: {
        jobRuns: {
          select: { id: true, bullmqJobId: true },
        },
      },
    });

    if (!existingJob) {
      next(new AppError('Search job not found', 404, 'SEARCH_JOB_NOT_FOUND'));
      return;
    }

    if (
      existingJob.status !== JobStatus.FAILED &&
      existingJob.status !== JobStatus.PARTIAL
    ) {
      next(
        new AppError(
          'Only failed or partial search jobs can be retried',
          409,
          'JOB_NOT_RETRYABLE'
        )
      );
      return;
    }

    let runNumber = nextRetryRunNumber(existingJob.jobRuns.length);
    const existingIds = new Set(
      existingJob.jobRuns.map(run => run.bullmqJobId)
    );
    let retryDeterministicJobId = buildDiscoveryDeterministicJobId(
      existingJob.id,
      runNumber
    );

    while (existingIds.has(retryDeterministicJobId)) {
      runNumber += 1;
      retryDeterministicJobId = buildDiscoveryDeterministicJobId(
        existingJob.id,
        runNumber
      );
    }

    const [updatedJob, jobRun] = await prisma.$transaction([
      prisma.searchJob.update({
        where: { id: existingJob.id },
        data: {
          status: JobStatus.PENDING,
          stage: JobStage.QUEUED,
          progress: 0,
          errorMessage: null,
          startedAt: null,
          completedAt: null,
        },
      }),
      prisma.jobRun.create({
        data: {
          searchJobId: existingJob.id,
          jobType: JobType.DISCOVER_BUSINESSES,
          bullmqJobId: retryDeterministicJobId,
          status: JobStatus.PENDING,
          attempts: 0,
        },
      }),
    ]);

    try {
      const enqueued = await enqueueDiscoveryJob({
        searchJobId: existingJob.id,
        bullmqJobId: retryDeterministicJobId,
      });

      setAuditContext(res, {
        entityId: existingJob.id,
        metadata: {
          runNumber,
          bullmqJobId: retryDeterministicJobId,
        },
      });

      res.status(202).json({
        success: true,
        data: {
          job: updatedJob,
          jobRun,
          enqueued: {
            jobId: enqueued.jobId,
            status: enqueued.status,
          },
        },
      });
    } catch (error) {
      await markRetryEnqueueFailure(
        existingJob.id,
        retryDeterministicJobId,
        error,
        new Date()
      );

      next(
        new AppError(
          'Discovery queue is unavailable; the search job retry was marked failed',
          503,
          'QUEUE_UNAVAILABLE'
        )
      );
    }
  } catch (error) {
    next(error);
  }
}
