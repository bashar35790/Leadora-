import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import type { RedisOptions } from 'ioredis';
import { env } from '../config/env.js';

/** Queue names shared with the worker daemon. */
export const API_QUEUES = {
  QUALIFICATION: 'qualification-queue',
} as const;

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 2000,
  },
  removeOnComplete: {
    count: 200,
  },
  removeOnFail: {
    count: 500,
  },
};

export interface QualificationJobPayload {
  leadId: string;
  outreachLanguage?: 'bn' | 'en';
  force?: boolean;
  requestedBy?: string | null;
}

export interface EnqueuedJob {
  jobId: string;
  status: 'QUEUED';
}

/**
 * BullMQ v5 rejects custom `jobId` values containing `:` unless they match the
 * legacy three-segment repeatable format. The deterministic domain ID is
 * `qualify:${leadId}`, so `:` is swapped for `-` to keep the Redis key 1:1.
 */
export function buildQualificationBullMqJobId(leadId: string): string {
  const id = leadId.trim();
  if (!id) {
    throw new Error('leadId is required to enqueue a qualification job');
  }
  return `qualify-${id}`;
}

export function parseRedisConnectionOptions(
  redisUrl = env.REDIS_URL
): RedisOptions {
  let parsed: URL;
  try {
    parsed = new URL(redisUrl);
  } catch {
    throw new Error('Invalid REDIS_URL configured for the API queue publisher');
  }

  if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') {
    throw new Error(
      `Unsupported Redis protocol "${parsed.protocol}" in REDIS_URL`
    );
  }

  const dbSegment = parsed.pathname.replace(/^\//, '');
  const db =
    dbSegment.length > 0 && /^\d+$/.test(dbSegment)
      ? Number.parseInt(dbSegment, 10)
      : 0;

  const options: RedisOptions = {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    db,
    // BullMQ requires maxRetriesPerRequest to be null on blocking connections.
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  };

  if (parsed.username) {
    options.username = decodeURIComponent(parsed.username);
  }

  if (parsed.password) {
    options.password = decodeURIComponent(parsed.password);
  }

  if (parsed.protocol === 'rediss:') {
    options.tls = {};
  }

  return options;
}

let qualificationQueue: Queue<QualificationJobPayload> | null = null;

function getQualificationQueue(): Queue<QualificationJobPayload> {
  if (!qualificationQueue) {
    qualificationQueue = new Queue<QualificationJobPayload>(
      API_QUEUES.QUALIFICATION,
      {
        connection: parseRedisConnectionOptions() as ConnectionOptions,
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      }
    );
  }

  return qualificationQueue;
}

/**
 * Enqueues an asynchronous lead qualification job.
 *
 * The deterministic job ID makes repeated requests idempotent while the job is
 * still waiting or active: BullMQ returns the existing job instead of adding a
 * duplicate.
 */
export async function enqueueQualificationJob(
  payload: QualificationJobPayload
): Promise<EnqueuedJob> {
  const leadId = payload.leadId?.trim();

  if (!leadId) {
    throw new Error('leadId is required to enqueue a qualification job');
  }

  const jobId = buildQualificationBullMqJobId(leadId);
  const job = await getQualificationQueue().add(
    'qualify-lead',
    {
      leadId,
      outreachLanguage: payload.outreachLanguage,
      force: payload.force,
      requestedBy: payload.requestedBy ?? null,
    },
    {
      jobId,
      // Deterministic IDs make concurrent requests idempotent, but a finished
      // job must be evicted so a later on-demand re-qualification can run.
      removeOnComplete: true,
      removeOnFail: true,
    }
  );

  return {
    jobId: job.id ?? jobId,
    status: 'QUEUED',
  };
}

/** Closes the API-side publisher connection (used during graceful shutdown). */
export async function closeApiQueues(): Promise<void> {
  if (!qualificationQueue) {
    return;
  }

  await qualificationQueue.close();
  qualificationQueue = null;
}
