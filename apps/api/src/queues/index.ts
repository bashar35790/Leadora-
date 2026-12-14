import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import type { RedisOptions } from 'ioredis';
import { env } from '../config/env.js';

/** Queue names shared with the worker daemon. */
export const API_QUEUES = {
  DISCOVERY: 'discovery-queue',
  QUALIFICATION: 'qualification-queue',
  EXPORT: 'export-queue',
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

export interface DiscoveryJobPayload {
  searchJobId: string;
  /** Domain-level deterministic ID (`discover:${searchJobId}` or `:run-${n}`). */
  bullmqJobId?: string;
  /** Optional retry run sequence (`>= 2` generates `discover:${id}:run-${n}`). */
  runNumber?: number;
}

export interface ExportJobPayload {
  exportHistoryId: string;
  spreadsheetId?: string;
  sheetName?: string;
  leadIds: string[];
  requestedBy?: string | null;
  skipDuplicates?: boolean;
}

export interface EnqueuedJob {
  jobId: string;
  status: 'QUEUED';
}

export interface EnqueuedExportJob extends EnqueuedJob {
  /** Domain-level deterministic ID (`export:${exportHistoryId}`). */
  deterministicJobId: string;
}

export interface EnqueuedDiscoveryJob extends EnqueuedJob {
  /**
   * Domain-level deterministic ID stored on `JobRun.bullmqJobId`. BullMQ
   * itself uses a colon-free variant of this value as the Redis key.
   */
  deterministicJobId: string;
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

/**
 * BullMQ Redis key for a Google Sheets export job. BullMQ v5 rejects `:` in
 * custom job IDs, so the domain ID `export:${exportHistoryId}` is swapped for
 * `-` to keep the Redis key 1:1 with the persisted export.
 */
export function buildExportDeterministicJobId(exportHistoryId: string): string {
  const id = exportHistoryId.trim();
  if (!id) {
    throw new Error('exportHistoryId is required to enqueue an export job');
  }
  return `export:${id}`;
}

export function buildExportBullMqJobId(exportHistoryId: string): string {
  return buildExportDeterministicJobId(exportHistoryId).replace(/:/g, '-');
}

/** Domain-level deterministic ID persisted on `JobRun.bullmqJobId`. */
export function buildDiscoveryDeterministicJobId(
  searchJobId: string,
  runNumber?: number
): string {
  const id = searchJobId.trim();
  if (!id) {
    throw new Error('searchJobId is required to enqueue a discovery job');
  }

  if (runNumber !== undefined) {
    if (!Number.isInteger(runNumber) || runNumber < 1) {
      throw new Error('runNumber must be a positive integer');
    }
    if (runNumber > 1) {
      return `discover:${id}:run-${runNumber}`;
    }
  }

  return `discover:${id}`;
}

/**
 * BullMQ Redis key for a discovery job. The domain ID contains `:`, which
 * BullMQ v5 rejects for custom `jobId`s, so it is swapped for `-`.
 */
export function buildDiscoveryBullMqJobId(
  searchJobId: string,
  runNumber?: number
): string {
  return buildDiscoveryDeterministicJobId(searchJobId, runNumber).replace(
    /:/g,
    '-'
  );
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
let discoveryQueue: Queue<DiscoveryJobPayload> | null = null;
let exportQueue: Queue<ExportJobPayload> | null = null;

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

function getDiscoveryQueue(): Queue<DiscoveryJobPayload> {
  if (!discoveryQueue) {
    discoveryQueue = new Queue<DiscoveryJobPayload>(API_QUEUES.DISCOVERY, {
      connection: parseRedisConnectionOptions() as ConnectionOptions,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
  }

  return discoveryQueue;
}

function getExportQueue(): Queue<ExportJobPayload> {
  if (!exportQueue) {
    exportQueue = new Queue<ExportJobPayload>(API_QUEUES.EXPORT, {
      connection: parseRedisConnectionOptions() as ConnectionOptions,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
  }

  return exportQueue;
}

/**
 * Enqueues a discovery pipeline run for a persisted `SearchJob`.
 *
 * `SearchJob` is always created before this call so the worker can load the
 * criteria. The deterministic ID prevents duplicate pipeline runs for the same
 * search job from concurrent requests.
 */
export async function enqueueDiscoveryJob(
  payload: DiscoveryJobPayload
): Promise<EnqueuedDiscoveryJob> {
  const searchJobId = payload.searchJobId?.trim();

  if (!searchJobId) {
    throw new Error('searchJobId is required to enqueue a discovery job');
  }

  const deterministicJobId =
    payload.bullmqJobId?.trim() ||
    buildDiscoveryDeterministicJobId(searchJobId, payload.runNumber);
  const jobId = deterministicJobId.replace(/:/g, '-');
  const job = await getDiscoveryQueue().add(
    'discover-businesses',
    {
      searchJobId,
      bullmqJobId: deterministicJobId,
    },
    {
      jobId,
      // The search job keeps the durable record; Redis only holds live work.
      removeOnComplete: true,
      removeOnFail: true,
    }
  );

  return {
    jobId: job.id ?? jobId,
    deterministicJobId,
    status: 'QUEUED',
  };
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

/**
 * Enqueues an asynchronous Google Sheets export for a persisted
 * `ExportHistory` record.
 *
 * The deterministic job ID (`export:${exportHistoryId}`) makes repeated
 * requests idempotent while the job is still waiting or active, and the worker
 * loads the lead rows by ID before appending them.
 */
export async function enqueueExportJob(
  payload: ExportJobPayload
): Promise<EnqueuedExportJob> {
  const exportHistoryId = payload.exportHistoryId?.trim();

  if (!exportHistoryId) {
    throw new Error('exportHistoryId is required to enqueue an export job');
  }

  const deterministicJobId = buildExportDeterministicJobId(exportHistoryId);
  const jobId = buildExportBullMqJobId(exportHistoryId);
  const job = await getExportQueue().add(
    'export-leads',
    {
      exportHistoryId,
      spreadsheetId: payload.spreadsheetId?.trim() || undefined,
      sheetName: payload.sheetName?.trim() || undefined,
      leadIds: payload.leadIds,
      requestedBy: payload.requestedBy ?? null,
      skipDuplicates: payload.skipDuplicates ?? true,
    },
    {
      jobId,
      // The ExportHistory row is the durable record; Redis only holds live work.
      removeOnComplete: true,
      removeOnFail: true,
    }
  );

  return {
    jobId: job.id ?? jobId,
    deterministicJobId,
    status: 'QUEUED',
  };
}

/** Closes the API-side publisher connections (used during graceful shutdown). */
export async function closeApiQueues(): Promise<void> {
  await Promise.all([
    qualificationQueue?.close(),
    discoveryQueue?.close(),
    exportQueue?.close(),
  ]);
  qualificationQueue = null;
  discoveryQueue = null;
  exportQueue = null;
}
