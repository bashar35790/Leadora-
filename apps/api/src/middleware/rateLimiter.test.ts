import { describe, it, expect } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import {
  createLoginRateLimiter,
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
} from './rateLimiter.js';

function createTestApp(): Express {
  const app = express();
  app.use(express.json());

  app.post('/api/v1/auth/login', createLoginRateLimiter(), (req, res) => {
    if (req.body.password === 'correct-password') {
      res.status(200).json({ success: true });
      return;
    }

    res.status(401).json({
      success: false,
      error: {
        message: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS',
      },
    });
  });

  return app;
}

function failedLogin(app: Express) {
  return request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'admin@dokanmela.local', password: 'wrong-password' });
}

describe('loginRateLimiter middleware', () => {
  it('allows 5 failed attempts and blocks the 6th with 429', async () => {
    const app = createTestApp();

    for (
      let attempt = 1;
      attempt <= LOGIN_RATE_LIMIT_MAX_ATTEMPTS;
      attempt += 1
    ) {
      const res = await failedLogin(app);
      expect(res.status).toBe(401);
    }

    const blocked = await failedLogin(app);
    expect(blocked.status).toBe(429);
    expect(blocked.body.success).toBe(false);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.headers['ratelimit']).toBeDefined();
  });

  it('does not count successful logins toward the limit', async () => {
    const app = createTestApp();

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'admin@dokanmela.local', password: 'correct-password' });
      expect(res.status).toBe(200);
    }

    const failed = await failedLogin(app);
    expect(failed.status).toBe(401);
  });

  it('fails open when a custom store throws an error', async () => {
    const failingStore = {
      increment: async () => {
        throw new Error('Redis unavailable');
      },
      decrement: async () => undefined,
      resetKey: async () => undefined,
    };

    const app = express();
    app.use(express.json());
    app.post(
      '/api/v1/auth/login',
      createLoginRateLimiter({ store: failingStore }),
      (_req, res) => {
        res.status(401).json({ success: false });
      }
    );

    const res = await failedLogin(app);
    expect(res.status).toBe(401);
  });
});
