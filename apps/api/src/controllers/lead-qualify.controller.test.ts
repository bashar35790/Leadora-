import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { authUserLookupMock } from '../test/mock-auth.js';
import { Role } from '@dokanmela/shared';

const mocks = vi.hoisted(() => ({
  enqueueQualificationJob: vi.fn(),
  findLead: vi.fn(),
}));

vi.mock('../queues/index.js', () => ({
  enqueueQualificationJob: mocks.enqueueQualificationJob,
}));

vi.mock('@dokanmela/db', () => ({
  prisma: {
    user: {
      findUnique: authUserLookupMock(),
    },
    lead: {
      findFirst: mocks.findLead,
      findUnique: mocks.findLead,
    },
  },
}));

import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';

const LEAD_ID = 'c1111111-1111-4111-8111-111111111111';
const JOB_ID = `qualify-${LEAD_ID}`;

function authCookie(role: Role = Role.MEMBER): string {
  const token = signAuthToken({
    id: role === Role.ADMIN ? 'admin-1' : 'member-1',
    email:
      role === Role.ADMIN ? 'admin@dokanmela.local' : 'member@dokanmela.local',
    name: role === Role.ADMIN ? 'Admin' : 'Member',
    role,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe('POST /api/v1/leads/:id/qualify', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findLead.mockResolvedValue({ id: LEAD_ID });
    mocks.enqueueQualificationJob.mockResolvedValue({
      jobId: JOB_ID,
      status: 'QUEUED',
    });
  });

  it('rejects unauthenticated callers with 401', async () => {
    const res = await request(createApp()).post(
      `/api/v1/leads/${LEAD_ID}/qualify`
    );

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(mocks.enqueueQualificationJob).not.toHaveBeenCalled();
  });

  it('rejects an invalid lead ID with 400', async () => {
    const res = await request(createApp())
      .post('/api/v1/leads/not-a-uuid/qualify')
      .set('Cookie', authCookie());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(mocks.enqueueQualificationJob).not.toHaveBeenCalled();
  });

  it('rejects an unsupported outreach language with 400', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie())
      .send({ outreachLanguage: 'fr' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(mocks.enqueueQualificationJob).not.toHaveBeenCalled();
  });

  it('returns 404 when the lead does not exist', async () => {
    mocks.findLead.mockResolvedValue(null);

    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
    expect(mocks.enqueueQualificationJob).not.toHaveBeenCalled();
  });

  it('enqueues the job and returns 202 Accepted with the job ID', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ outreachLanguage: 'en', force: true });

    expect(res.status).toBe(202);
    expect(res.body).toEqual({
      success: true,
      data: {
        jobId: JOB_ID,
        status: 'QUEUED',
      },
    });
    expect(mocks.enqueueQualificationJob).toHaveBeenCalledWith({
      leadId: LEAD_ID,
      outreachLanguage: 'en',
      force: true,
      requestedBy: 'member-1',
    });
  });

  it('propagates enqueue failures to the error handler', async () => {
    mocks.enqueueQualificationJob.mockRejectedValue(
      new Error('Redis connection refused')
    );

    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_SERVER_ERROR');
  });
});
