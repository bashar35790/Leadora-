import type { ConnectionOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  createRedisConnection,
  parseRedisConnectionOptions,
  verifyRedisConnection,
  workerEnv,
} from './config/redis.js';
import {
  closeWorkerQueues,
  createWorkerQueues,
  type WorkerQueueRegistry,
} from './queues/index.js';

export interface WorkerDaemonRuntime {
  redis: Redis;
  queues: WorkerQueueRegistry;
  shutdown: () => Promise<void>;
}

export async function startWorkerDaemon(): Promise<WorkerDaemonRuntime> {
  const redis = createRedisConnection(workerEnv.REDIS_URL);
  await verifyRedisConnection(redis);

  const queueConnection = parseRedisConnectionOptions(
    workerEnv.REDIS_URL
  ) as ConnectionOptions;
  const queues = createWorkerQueues(queueConnection);

  console.log('[DokanMela Worker] Connected to Redis successfully');
  console.log(
    `[DokanMela Worker] Queues initialized: ${queues.all.map(q => q.name).join(', ')}`
  );
  console.log(
    `[DokanMela Worker] Browser inspection enabled: ${workerEnv.ENABLE_BROWSER_INSPECTION}`
  );

  let closing = false;
  const shutdown = async () => {
    if (closing) {
      return;
    }
    closing = true;
    await closeWorkerQueues(queues);
    await redis.quit();
  };

  return {
    redis,
    queues,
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
