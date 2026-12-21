import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { JobStage, JobStatus, JobType, prisma } from '@dokanmela/db';
import { createSearchJobSchema, searchJobQuerySchema } from '@dokanmela/shared';
import { AppError } from '../middleware/errorHandler.js';
import {
  buildDiscoveryDeterministicJobId,
  enqueueDiscoveryJob,
} from '../queues/index.js';

const searchJobIdParamSchema = z.object({
  id: z.string().uuid('Search job ID must be a valid UUID'),
});

const MAX_ERROR_MESSAGE_CHARS = 2000;

/**
 * `keywords` is a free-form list; trimming and de-duplicating here keeps the
 * persisted criteria canonical before they reach the provider queries.
 */
export function normalizeSearchKeywords(keywords: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const keyword of keywords) {
    const trimmed = typeof keyword === 'string' ? keyword.trim() : '';
    const key = trimmed.toLowerCase();

    if (!trimmed || seen.has(key)) {
      continue;
    }

    seen.add(key);
    normalized.push(trimmed);
  }

  return normalized;
}

function errorMessageFrom(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return (message.trim() || 'Discovery job could not be queued').slice(
    0,
    MAX_ERROR_MESSAGE_CHARS
  );
}

/**
 * Marks the durable records as failed when BullMQ is unreachable, so the UI
 * shows a terminal failure instead of a job stuck at 0% forever. Tracking
 * errors are swallowed: the queue error is the actionable one.
 */
async function markEnqueueFailure(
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
 * POST /api/v1/discovery/search
 *
 * Validates the search criteria, persists a `SearchJob` for durable progress
 * tracking, creates the first `JobRun`, and hands the pipeline to the worker
 * through the discovery queue. Returns `202 Accepted` so the client starts
 * polling `GET /api/v1/discovery/jobs/:id`.
 */
export async function createDiscoverySearchJob(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = createSearchJobSchema.parse(req.body ?? {});
    const createdById = req.user?.id;

    if (!createdById) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const searchJob = await prisma.searchJob.create({
      data: {
        category: input.category,
        location: input.location,
        keywords: normalizeSearchKeywords(input.keywords),
        leadLimit: input.leadLimit,
        requireFacebook: input.requireFacebook,
        requirePhone: input.requirePhone,
        noWebsiteOnly: input.noWebsiteOnly,
        includeUnknownWebsite: input.includeUnknownWebsite,
        createdById,
      },
    });

    const deterministicJobId = buildDiscoveryDeterministicJobId(searchJob.id);

    // The pending run exists before the job is enqueued so a fast worker
    // updates this row instead of creating a second one.
    await prisma.jobRun.create({
      data: {
        searchJobId: searchJob.id,
        jobType: JobType.DISCOVER_BUSINESSES,
        bullmqJobId: deterministicJobId,
        status: JobStatus.PENDING,
        attempts: 0,
      },
    });

    try {
      const enqueued = await enqueueDiscoveryJob({
        searchJobId: searchJob.id,
        bullmqJobId: deterministicJobId,
      });

      res.status(202).json({
        success: true,
        data: {
          job: searchJob,
          enqueued: {
            jobId: enqueued.jobId,
            status: enqueued.status,
          },
        },
      });
    } catch (error) {
      await markEnqueueFailure(
        searchJob.id,
        deterministicJobId,
        error,
        new Date()
      );

      next(
        new AppError(
          'Discovery queue is unavailable; the search job was marked failed',
          503,
          'QUEUE_UNAVAILABLE'
        )
      );
    }
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/v1/discovery/jobs/:id
 *
 * Returns the search criteria, live progress (`status`, `stage`, `progress`,
 * `totalFound`, `qualifiedCount`) and every recorded run so the client can
 * render stage-by-stage progress while polling.
 */
export async function getDiscoverySearchJob(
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

    const job = await prisma.searchJob.findFirst({
      where: { id, createdById: userId },
      include: {
        jobRuns: { orderBy: { createdAt: 'desc' } },
        createdBy: {
          select: { id: true, email: true, name: true, role: true },
        },
      },
    });

    if (!job) {
      next(new AppError('Search job not found', 404, 'SEARCH_JOB_NOT_FOUND'));
      return;
    }

    res.status(200).json({
      success: true,
      data: { job },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/v1/discovery/jobs
 *
 * Paginated search history used by the jobs dashboard. Active jobs are polled
 * by the client; completed/failed jobs are terminal and stop refetching.
 */
export async function listDiscoverySearchJobs(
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

    const query = searchJobQuerySchema.parse(req.query);
    const where = {
      createdById: userId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.stage ? { stage: query.stage } : {}),
    };

    const [jobs, total] = await Promise.all([
      prisma.searchJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      prisma.searchJob.count({ where }),
    ]);

    const totalPages = Math.ceil(total / query.limit);

    res.status(200).json({
      success: true,
      data: {
        jobs,
        pagination: {
          total,
          page: query.page,
          limit: query.limit,
          totalPages,
          hasNextPage: query.page < totalPages,
          hasPrevPage: query.page > 1,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}
