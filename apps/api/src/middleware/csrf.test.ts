import { describe, it, expect } from 'vitest';
import express, { Express } from 'express';
import request from 'supertest';
import { csrfProtection } from './csrf.js';
import { errorHandler } from './errorHandler.js';

function createTestApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(csrfProtection);

  app.get('/read', (_req, res) => {
    res.status(200).json({ success: true });
  });
  app.post('/mutate', (_req, res) => {
    res.status(200).json({ success: true });
  });
  app.patch('/mutate', (_req, res) => {
    res.status(200).json({ success: true });
  });
  app.delete('/mutate', (_req, res) => {
    res.status(200).json({ success: true });
  });

  app.use(errorHandler);
  return app;
}

describe('csrfProtection middleware', () => {
  it('allows same-origin JSON mutations', async () => {
    const res = await request(createTestApp())
      .post('/mutate')
      .set('Origin', 'http://localhost:3000')
      .send({ name: 'test' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('allows requests from an allowed origin using a Referer header', async () => {
    const res = await request(createTestApp())
      .post('/mutate')
      .set('Referer', 'http://localhost:3000/leads')
      .send({ name: 'test' });

    expect(res.status).toBe(200);
  });

  it('rejects cross-origin mutations with 403 Forbidden', async () => {
    const res = await request(createTestApp())
      .post('/mutate')
      .set('Origin', 'https://evil.example.com')
      .send({ name: 'test' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
  });

  it('rejects cross-site form submissions with 403 Forbidden', async () => {
    const res = await request(createTestApp())
      .post('/mutate')
      .set('Origin', 'http://localhost:3000')
      .type('form')
      .send({ name: 'test' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_CONTENT_TYPE_REJECTED');
  });

  it('rejects multipart form submissions with 403 Forbidden', async () => {
    const res = await request(createTestApp())
      .patch('/mutate')
      .set('Origin', 'http://localhost:3000')
      .field('name', 'test');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_CONTENT_TYPE_REJECTED');
  });

  it('allows bodyless mutations such as logout', async () => {
    const res = await request(createTestApp())
      .post('/mutate')
      .set('Origin', 'http://localhost:3000');

    expect(res.status).toBe(200);
  });

  it('allows non-browser clients without Origin or Referer headers', async () => {
    const res = await request(createTestApp()).post('/mutate').send({ a: 1 });

    expect(res.status).toBe(200);
  });

  it('does not block safe GET requests from other origins', async () => {
    const res = await request(createTestApp())
      .get('/read')
      .set('Origin', 'https://evil.example.com');

    expect(res.status).toBe(200);
  });

  it('rejects the null origin sent by sandboxed documents', async () => {
    const res = await request(createTestApp())
      .post('/mutate')
      .set('Origin', 'null')
      .send({ name: 'test' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
  });
});
