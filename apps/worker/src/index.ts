import type { ConnectionOptions, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  createRedisConnection,
  parseRedisConnectionOptions,
  verifyRedisConnection,
  workerEnv,
} from './config/redis.js';
import {
  createDiscoveryWorker,
  type DiscoveryProcessorDependencies,
} from './processors/discovery.processor.js';
import {
  createVerificationWorker,
  type VerificationProcessorDependencies,
} from './processors/verification.processor.js';
import {
  createQualificationWorker,
  type QualificationProcessorDependencies,
} from './processors/qualification.processor.js';
import {
  createBrowserInspectWorker,
  type BrowserInspectProcessorDependencies,
} from './processors/browser-inspect.processor.js';
import {
  closeWorkerQueues,
  createWorkerQueues,
  type WorkerQueueRegistry,
} from './queues/index.js';

export interface WorkerDaemonOptions {
  /** Optional dependency overrides for the discovery processor (tests, DI). */
  discovery?: DiscoveryProcessorDependencies;
  /** Number of concurrent discovery jobs; defaults to 2. */
  discoveryConcurrency?: number;
  /** Optional dependency overrides for the verification processor. */
  verification?: VerificationProcessorDependencies;
  /** Number of concurrent website probes; defaults to 4. */
  verificationConcurrency?: number;
  /** Optional dependency overrides for the qualification processor. */
  qualification?: QualificationProcessorDependencies;
  /** Number of concurrent AI qualification jobs; defaults to 2. */
  qualificationConcurrency?: number;
  /** Optional dependency overrides for the browser inspection processor. */
  browserInspect?: BrowserInspectProcessorDependencies;
  /** Number of concurrent headless browsers; defaults to 1. */
  browserInspectConcurrency?: number;
  /**
   * Starts the optional Playwright worker. Defaults to the
   * `ENABLE_BROWSER_INSPECTION` environment flag.
   */
  enableBrowserInspection?: boolean;
}

export interface WorkerDaemonRuntime {
  redis: Redis;
  queues: WorkerQueueRegistry;
  workers: readonly Worker[];
  shutdown: () => Promise<void>;
}

export async function startWorkerDaemon(
  options: WorkerDaemonOptions = {}
): Promise<WorkerDaemonRuntime> {
  const redis = createRedisConnection(workerEnv.REDIS_URL);
  await verifyRedisConnection(redis);

  const queueConnection = parseRedisConnectionOptions(
    workerEnv.REDIS_URL
  ) as ConnectionOptions;
  const queues = createWorkerQueues(queueConnection);

  const discoveryWorker = createDiscoveryWorker(
    queueConnection,
    options.discovery ?? {},
    options.discoveryConcurrency ?? 2
  );
  const verificationWorker = createVerificationWorker(
    queueConnection,
    options.verification ?? {},
    options.verificationConcurrency ?? 4
  );
  const qualificationWorker = createQualificationWorker(
    queueConnection,
    options.qualification ?? {},
    options.qualificationConcurrency ?? 2
  );
  const browserInspectionEnabled =
    options.enableBrowserInspection ?? workerEnv.ENABLE_BROWSER_INSPECTION;
  // Playwright is optional: the worker is only registered when the flag is on,
  // so a lean deployment never pays for Chromium or the extra event loop.
  const browserInspectWorker = browserInspectionEnabled
    ? createBrowserInspectWorker(
        queueConnection,
        options.browserInspect ?? {},
        options.browserInspectConcurrency ?? 1
      )
    : null;
  const workers: readonly Worker[] = [
    discoveryWorker,
    verificationWorker,
    qualificationWorker,
    ...(browserInspectWorker ? [browserInspectWorker] : []),
  ];

  console.log('[DokanMela Worker] Connected to Redis successfully');
  console.log(
    `[DokanMela Worker] Queues initialized: ${queues.all.map(q => q.name).join(', ')}`
  );
  console.log(
    `[DokanMela Worker] Workers started: ${workers.map(worker => worker.name).join(', ')}`
  );
  console.log(
    `[DokanMela Worker] Browser inspection enabled: ${browserInspectionEnabled}`
  );

  let closing = false;
  const shutdown = async () => {
    if (closing) {
      return;
    }
    closing = true;
    // Closing a BullMQ worker stops consumption and waits for active jobs.
    await Promise.all(workers.map(worker => worker.close()));
    await closeWorkerQueues(queues);
    await redis.quit();
  };

  return {
    redis,
    queues,
    workers,
    shutdown,
  };
}

function isDirectEntrypoint(): boolean {
  const entry = process.argv[1];
  return Boolean(
    entry && (entry.endsWith('index.ts') || entry.endsWith('index.js'))
  );
}

if (isDirectEntrypoint()) {
  startWorkerDaemon()
    .then(runtime => {
      const handleSignal = (signal: string) => {
        console.log(
          `[DokanMela Worker] Received ${signal}, closing worker connections...`
        );
        void runtime.shutdown().finally(() => process.exit(0));
      };

      process.once('SIGINT', () => handleSignal('SIGINT'));
      process.once('SIGTERM', () => handleSignal('SIGTERM'));
    })
    .catch(error => {
      console.error('[DokanMela Worker] Failed to start:', error);
      process.exit(1);
    });
}
