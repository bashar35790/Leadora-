import path from 'node:path';
import dotenv from 'dotenv';
import { Redis, type RedisOptions } from 'ioredis';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const workerEnvSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  USE_MOCK_PROVIDERS: z
    .union([z.boolean(), z.string()])
    .transform(val => val === true || val === 'true')
    .default(true),
  ENABLE_BROWSER_INSPECTION: z
    .union([z.boolean(), z.string()])
    .transform(val => val === true || val === 'true')
    .default(false),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function loadWorkerEnv(
  source: NodeJS.ProcessEnv = process.env
): WorkerEnv {
  return workerEnvSchema.parse(source);
}

export const workerEnv: WorkerEnv = loadWorkerEnv();

export function parseRedisConnectionOptions(
  redisUrl = workerEnv.REDIS_URL
): RedisOptions {
  let parsed: URL;
  try {
    parsed = new URL(redisUrl);
  } catch {
    throw new Error(`Invalid REDIS_URL provided: ${redisUrl}`);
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
    // BullMQ requires maxRetriesPerRequest to be null on blocking connections
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy: times => Math.min(times * 250, 5000),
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

export function createRedisConnection(
  redisUrl = workerEnv.REDIS_URL,
  overrides: Partial<RedisOptions> = {}
): Redis {
  const options: RedisOptions = {
    ...parseRedisConnectionOptions(redisUrl),
    ...overrides,
  };

  const client = new Redis(options);
  client.on('error', err => {
    const detail =
      err.message || (err as { code?: string }).code || String(err);
    console.error('[DokanMela Worker] Redis connection error:', detail);
  });

  return client;
}

export async function verifyRedisConnection(client: Redis): Promise<string> {
  const response = await client.ping();
  if (response !== 'PONG') {
    throw new Error(`Unexpected Redis PING response: ${response}`);
  }
  return response;
}
