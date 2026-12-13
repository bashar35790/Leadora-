import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import { parseRedisConnectionOptions, workerEnv } from '../config/redis.js';

export const WORKER_QUEUES = {
  DISCOVERY: 'discovery-queue',
  VERIFICATION: 'verification-queue',
  QUALIFICATION: 'qualification-queue',
  EXPORT: 'export-queue',
  BROWSER_INSPECT: 'browser-inspect-queue',
} as const;

export type WorkerQueueName =
  (typeof WORKER_QUEUES)[keyof typeof WORKER_QUEUES];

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

export interface WorkerQueueRegistry {
  discoveryQueue: Queue;
  verificationQueue: Queue;
  qualificationQueue: Queue;
  exportQueue: Queue;
  browserInspectQueue: Queue;
  all: readonly Queue[];
}

export function createWorkerQueues(
  connection: ConnectionOptions = parseRedisConnectionOptions(
    workerEnv.REDIS_URL
  ) as ConnectionOptions
): WorkerQueueRegistry {
  const discoveryQueue = new Queue(WORKER_QUEUES.DISCOVERY, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  const verificationQueue = new Queue(WORKER_QUEUES.VERIFICATION, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  const qualificationQueue = new Queue(WORKER_QUEUES.QUALIFICATION, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  const exportQueue = new Queue(WORKER_QUEUES.EXPORT, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  const browserInspectQueue = new Queue(WORKER_QUEUES.BROWSER_INSPECT, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  return {
    discoveryQueue,
    verificationQueue,
    qualificationQueue,
    exportQueue,
    browserInspectQueue,
    all: [
      discoveryQueue,
      verificationQueue,
      qualificationQueue,
      exportQueue,
      browserInspectQueue,
    ],
  };
}

export async function closeWorkerQueues(
  registry: WorkerQueueRegistry
): Promise<void> {
  await Promise.all(registry.all.map(queue => queue.close()));
}
