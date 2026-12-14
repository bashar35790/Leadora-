import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  queueInstances: [] as Array<{
    name: string;
    options: unknown;
    close: ReturnType<typeof vi.fn>;
  }>,
  workerInstances: [] as Array<{
    name: string;
    options: unknown;
    pause: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  }>,
  ping: vi.fn(async () => 'PONG'),
  quit: vi.fn(async () => 'OK'),
  on: vi.fn(),
}));

vi.mock('bullmq', () => ({
  Queue: class MockQueue {
    public name: string;
    public options: unknown;
    public close = vi.fn(async () => undefined);

    constructor(name: string, options: unknown) {
      this.name = name;
      this.options = options;
      mocks.queueInstances.push({
        name,
        options,
        close: this.close,
      });
    }
  },
  Worker: class MockWorker {
    public name: string;
    public options: unknown;
    public pause = vi.fn(async () => undefined);
    public close = vi.fn(async () => undefined);

    constructor(name: string, _processor: unknown, options: unknown) {
      this.name = name;
      this.options = options;
      mocks.workerInstances.push({
        name,
        options,
        pause: this.pause,
        close: this.close,
      });
    }
  },
}));

vi.mock('ioredis', () => ({
  Redis: class MockRedis {
    public options: unknown;
    public ping = mocks.ping;
    public quit = mocks.quit;
    public on = mocks.on;

    constructor(options: unknown) {
      this.options = options;
    }
  },
}));

import { loadWorkerEnv, parseRedisConnectionOptions } from '../config/redis.js';
import {
  WORKER_QUEUES,
  closeWorkerQueues,
  createWorkerQueues,
} from './index.js';
import { startWorkerDaemon } from '../index.js';

describe('Worker Redis configuration and BullMQ queue setup', () => {
  beforeEach(() => {
    mocks.queueInstances.length = 0;
    mocks.workerInstances.length = 0;
    vi.clearAllMocks();
  });

  it('parses standard and TLS Redis URLs with BullMQ maxRetriesPerRequest: null', () => {
    const standard = parseRedisConnectionOptions('redis://localhost:6379');
    expect(standard).toMatchObject({
      host: 'localhost',
      port: 6379,
      db: 0,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    expect(standard.tls).toBeUndefined();

    const secured = parseRedisConnectionOptions(
      'rediss://default:s3cr3t@redis.internal:6380/2'
    );
    expect(secured).toMatchObject({
      host: 'redis.internal',
      port: 6380,
      username: 'default',
      password: 's3cr3t',
      db: 2,
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      tls: {},
    });
  });

  it('throws cleanly on invalid REDIS_URL', () => {
    expect(() => parseRedisConnectionOptions('not-a-url')).toThrow(
      /Invalid REDIS_URL/i
    );
    expect(() => parseRedisConnectionOptions('http://localhost:6379')).toThrow(
      /Unsupported Redis protocol/i
    );
  });

  it('parses worker environment boolean flags', () => {
    const env = loadWorkerEnv({
      NODE_ENV: 'development',
      REDIS_URL: 'redis://localhost:6379',
      USE_MOCK_PROVIDERS: 'true',
      ENABLE_BROWSER_INSPECTION: 'true',
    });

    expect(env.USE_MOCK_PROVIDERS).toBe(true);
    expect(env.ENABLE_BROWSER_INSPECTION).toBe(true);
  });

  it('initializes all five required BullMQ queues and closes them cleanly', async () => {
    const registry = createWorkerQueues({
      host: 'localhost',
      port: 6379,
      maxRetriesPerRequest: null,
    });

    expect(registry.all.map(q => q.name)).toEqual([
      WORKER_QUEUES.DISCOVERY,
      WORKER_QUEUES.VERIFICATION,
      WORKER_QUEUES.QUALIFICATION,
      WORKER_QUEUES.EXPORT,
      WORKER_QUEUES.BROWSER_INSPECT,
    ]);

    expect(registry.all.map(q => q.name)).toEqual([
      'discovery-queue',
      'verification-queue',
      'qualification-queue',
      'export-queue',
      'browser-inspect-queue',
    ]);

    await closeWorkerQueues(registry);
    for (const instance of mocks.queueInstances) {
      expect(instance.close).toHaveBeenCalledTimes(1);
    }
  });

  it('verifies Redis connectivity, initializes queues, and starts the discovery worker', async () => {
    const runtime = await startWorkerDaemon({
      discovery: {
        env: {
          GEMINI_MODEL: 'gemini-2.5-flash',
          USE_MOCK_PROVIDERS: 'true',
        },
      },
      enableBrowserInspection: false,
    });

    expect(mocks.ping).toHaveBeenCalledTimes(1);
    expect(runtime.queues.all).toHaveLength(5);
    expect(runtime.workers.map(worker => worker.name)).toEqual([
      WORKER_QUEUES.DISCOVERY,
      WORKER_QUEUES.VERIFICATION,
      WORKER_QUEUES.QUALIFICATION,
      WORKER_QUEUES.EXPORT,
    ]);
    expect(mocks.workerInstances).toHaveLength(4);

    await runtime.shutdown();
    for (const instance of mocks.workerInstances) {
      expect(instance.pause).toHaveBeenCalledWith(true);
      expect(instance.close).toHaveBeenCalledTimes(1);
    }
    expect(mocks.quit).toHaveBeenCalledTimes(1);
  });

  it('starts the Playwright inspection worker only when the flag is enabled', async () => {
    const runtime = await startWorkerDaemon({
      discovery: {
        env: {
          GEMINI_MODEL: 'gemini-2.5-flash',
          USE_MOCK_PROVIDERS: 'true',
        },
      },
      enableBrowserInspection: true,
      browserInspectConcurrency: 2,
    });

    expect(runtime.workers.map(worker => worker.name)).toEqual([
      WORKER_QUEUES.DISCOVERY,
      WORKER_QUEUES.VERIFICATION,
      WORKER_QUEUES.QUALIFICATION,
      WORKER_QUEUES.EXPORT,
      WORKER_QUEUES.BROWSER_INSPECT,
    ]);

    const browserWorker = mocks.workerInstances.find(
      instance => instance.name === WORKER_QUEUES.BROWSER_INSPECT
    );
    expect(browserWorker?.options).toMatchObject({ concurrency: 2 });

    await runtime.shutdown();
  });
});
