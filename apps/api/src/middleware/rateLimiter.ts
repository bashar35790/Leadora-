import rateLimit, { Options } from 'express-rate-limit';

export const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 5;

/**
 * Rate limits the login endpoint to 5 failed attempts per 15 minutes per IP.
 *
 * Successful logins are not counted (`skipSuccessfulRequests`), so legitimate
 * users are only throttled after repeated authentication failures. Uses an
 * in-memory store for the MVP; Phase 8 will swap to a Redis store for
 * multi-instance deployments.
 */
export function createLoginRateLimiter(
  overrides: Partial<Options> = {}
): ReturnType<typeof rateLimit> {
  return rateLimit({
    windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
    limit: LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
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
