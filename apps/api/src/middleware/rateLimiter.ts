import rateLimit, { Options, RateLimitRequestHandler } from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import Redis from 'ioredis';
import { env } from '../config/env.js';

export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 5;

const redisClient = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  lazyConnect: true,
});

redisClient.on('error', (err: Error) => {
  console.error('[rate-limiter] Redis connection error:', err);
});

type RedisReply = boolean | number | string | (boolean | number | string)[];

const sendCommand = (command: string, ...args: (string | number)[]): Promise<RedisReply> => {
  return redisClient.call(command, ...args) as Promise<RedisReply>;
};


export function createLoginRateLimiter(
  overrides: Partial<Options> = {}
): RateLimitRequestHandler {
  const store = new RedisStore({
    sendCommand,
  });

  return rateLimit({
    windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
    limit: LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    store,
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

export const loginRateLimiter = createLoginRateLimiter();
