import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from './server.js';

describe('Server Bootstrap', () => {
  it('GET /health should return 200 OK with service details and security headers', async () => {
    const app = createApp();
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.service).toBe('dokanmela-api');
    expect(typeof res.body.uptime).toBe('number');
    expect(res.headers['content-security-policy']).toContain(
      "default-src 'self'"
    );
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe(
      'strict-origin-when-cross-origin'
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('GET /api/v1 should return 200 OK with api info', async () => {
    const app = createApp();
    const res = await request(app).get('/api/v1');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.version).toBe('v1');
  });
});
