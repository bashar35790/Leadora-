import type { JobRun, PrismaClient } from '@dokanmela/db';
import { JobStatus, JobType, prisma as defaultPrisma } from '@dokanmela/db';

const MAX_ERROR_MESSAGE_CHARS = 2000;
const MAX_ERROR_STACK_CHARS = 8000;

export interface CreatePendingJobRunInput {
  searchJobId: string;
  jobType: JobType;
  bullmqJobId: string;
}

export interface MarkJobRunStartedInput {
  searchJobId: string;
  jobType: JobType;
  bullmqJobId: string;
  attemptNumber?: number;
  now?: Date;
}

export interface MarkJobRunCompletedInput {
  searchJobId: string;
  bullmqJobId: string;
  now?: Date;
}

export interface MarkJobRunFailedInput {
  searchJobId: string;
  bullmqJobId: string;
  error: unknown;
  now?: Date;
}

export interface MarkJobRunCancelledInput {
  searchJobId: string;
  bullmqJobId: string;
  now?: Date;
}

function requireText(value: string, label: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    throw new Error(`${label} is required for JobRun tracking`);
  }
  return trimmed;
}

function resolveTimestamp(value: Date | undefined): Date {
  if (value === undefined) {
    return new Date();
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error('JobRun timestamp must be a valid Date');
  }
  return value;
}

function serializeError(error: unknown): {
  errorMessage: string;
  errorStack: string | null;
} {
  if (error instanceof Error) {
    const message = (error.message || error.name || 'Job execution failed')
      .trim()
      .slice(0, MAX_ERROR_MESSAGE_CHARS);
    const stack = error.stack
      ? error.stack.slice(0, MAX_ERROR_STACK_CHARS)
      : null;
    return { errorMessage: message, errorStack: stack };
  }

  if (typeof error === 'string') {
    return {
      errorMessage:
        error.trim().slice(0, MAX_ERROR_MESSAGE_CHARS) ||
        'Job execution failed',
      errorStack: null,
    };
  }

  return {
    errorMessage: String(error).slice(0, MAX_ERROR_MESSAGE_CHARS),
    errorStack: null,
  };
}

export class JobRunService {
  constructor(private readonly client: PrismaClient = defaultPrisma) {}

  async ensurePendingRun(input: CreatePendingJobRunInput): Promise<JobRun> {
    const searchJobId = requireText(input.searchJobId, 'searchJobId');
    const bullmqJobId = requireText(input.bullmqJobId, 'bullmqJobId');

    return this.client.jobRun.upsert({
      where: {
        searchJobId_bullmqJobId: {
          searchJobId,
          bullmqJobId,
        },
      },
      create: {
        searchJobId,
        jobType: input.jobType,
        bullmqJobId,
        status: JobStatus.PENDING,
        attempts: 0,
      },
      update: {
        status: JobStatus.PENDING,
        errorMessage: null,
        errorStack: null,
        finishedAt: null,
      },
    });
  }

  async markStarted(input: MarkJobRunStartedInput): Promise<JobRun> {
    const searchJobId = requireText(input.searchJobId, 'searchJobId');
    const bullmqJobId = requireText(input.bullmqJobId, 'bullmqJobId');
    const startedAt = resolveTimestamp(input.now);

    const attemptsUpdate =
      input.attemptNumber !== undefined
        ? input.attemptNumber
        : { increment: 1 };

    return this.client.jobRun.upsert({
      where: {
        searchJobId_bullmqJobId: {
          searchJobId,
          bullmqJobId,
        },
      },
      create: {
        searchJobId,
        jobType: input.jobType,
        bullmqJobId,
        status: JobStatus.ACTIVE,
        attempts: input.attemptNumber ?? 1,
        startedAt,
        finishedAt: null,
        errorMessage: null,
        errorStack: null,
      },
      update: {
        status: JobStatus.ACTIVE,
        attempts: attemptsUpdate,
        startedAt,
        finishedAt: null,
        errorMessage: null,
        errorStack: null,
      },
    });
  }

  async markCompleted(input: MarkJobRunCompletedInput): Promise<JobRun> {
    const searchJobId = requireText(input.searchJobId, 'searchJobId');
    const bullmqJobId = requireText(input.bullmqJobId, 'bullmqJobId');
    const finishedAt = resolveTimestamp(input.now);

    return this.client.jobRun.update({
      where: {
        searchJobId_bullmqJobId: {
          searchJobId,
          bullmqJobId,
        },
      },
      data: {
        status: JobStatus.COMPLETED,
        finishedAt,
        errorMessage: null,
        errorStack: null,
      },
    });
  }

  async markFailed(input: MarkJobRunFailedInput): Promise<JobRun> {
    const searchJobId = requireText(input.searchJobId, 'searchJobId');
    const bullmqJobId = requireText(input.bullmqJobId, 'bullmqJobId');
    const finishedAt = resolveTimestamp(input.now);
    const { errorMessage, errorStack } = serializeError(input.error);

    return this.client.jobRun.update({
      where: {
        searchJobId_bullmqJobId: {
          searchJobId,
          bullmqJobId,
        },
      },
      data: {
        status: JobStatus.FAILED,
        finishedAt,
        errorMessage,
        errorStack,
      },
    });
  }

  async markCancelled(input: MarkJobRunCancelledInput): Promise<JobRun> {
    const searchJobId = requireText(input.searchJobId, 'searchJobId');
    const bullmqJobId = requireText(input.bullmqJobId, 'bullmqJobId');
    const finishedAt = resolveTimestamp(input.now);

    return this.client.jobRun.update({
      where: {
        searchJobId_bullmqJobId: {
          searchJobId,
          bullmqJobId,
        },
      },
      data: {
        status: JobStatus.CANCELLED,
        finishedAt,
      },
    });
  }

  async trackExecution<T>(
    input: MarkJobRunStartedInput,
    handler: () => Promise<T>
  ): Promise<T> {
    await this.markStarted(input);

    try {
      const result = await handler();
      await this.markCompleted({
        searchJobId: input.searchJobId,
        bullmqJobId: input.bullmqJobId,
      });
      return result;
    } catch (error) {
      await this.markFailed({
        searchJobId: input.searchJobId,
        bullmqJobId: input.bullmqJobId,
        error,
      });
      throw error;
    }
  }
}
