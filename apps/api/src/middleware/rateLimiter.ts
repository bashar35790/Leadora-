import rateLimit, {
  Options,
  RateLimitRequestHandler,
  type Store,
} from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import Redis from 'ioredis';
import { env } from '../config/env.js';

export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 5;

type RedisReply = boolean | number | string | (boolean | number | string)[];

let rateLimitRedisClient: Redis | null = null;

function getRateLimitRedisClient(): Redis {
  if (!rateLimitRedisClient) {
    rateLimitRedisClient = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      lazyConnect: true,
    });

    rateLimitRedisClient.on('error', (err: Error) => {
      console.warn('[rate-limiter] Redis connection error:', err.message);
    });
  }

  return rateLimitRedisClient;
}

export function createRedisRateLimitStore(
  prefix = 'rl:auth:'
): Store {
  const client = getRateLimitRedisClient();

  return new RedisStore({
    prefix,
    sendCommand: (command: string, ...args: (string | number)[]) =>
      client.call(command, ...args) as Promise<RedisReply>,
  });
}

export function createLoginRateLimiter(
  overrides: Partial<Options> = {}
): RateLimitRequestHandler {
  const store =
    overrides.store ??
    (env.NODE_ENV === 'test' ? undefined : createRedisRateLimitStore());

  return rateLimit({
    windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
    limit: LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    // Fail open if Redis is unavailable so auth remains functional.
    passOnStoreError: true,
    ...(store ? { store } : {}),
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: {
          message: 'Too many failed login attempts. Please try again later.',
          code: 'RATE_LIMITED',
        },
      });
    },
    ...overrides,
  });
}

export async function closeRateLimiterRedis(): Promise<void> {
  if (!rateLimitRedisClient) {
    return;
  }

  const client = rateLimitRedisClient;
  rateLimitRedisClient = null;
  await client.quit().catch(() => undefined);
}

export const loginRateLimiter = createLoginRateLimiter();
