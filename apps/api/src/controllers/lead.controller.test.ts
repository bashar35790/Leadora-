import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { LeadStatus, Role, WebsiteStatus } from '@dokanmela/shared';
import { authUserLookupMock } from '../test/mock-auth.js';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  leadFindMany: vi.fn(),
  leadCount: vi.fn(),
  leadFindFirst: vi.fn(),
  leadUpdate: vi.fn(),
  leadUpdateMany: vi.fn(),
  leadDeleteMany: vi.fn(),
  leadGroupBy: vi.fn(),
  leadContactCount: vi.fn(),
  leadNoteFindMany: vi.fn(),
  leadNoteCreate: vi.fn(),
  activityFindMany: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
  cacheDel: vi.fn(),
}));

vi.mock('@dokanmela/db', async importOriginal => {
  const actual = await importOriginal<typeof import('@dokanmela/db')>();
  return {
    ...actual,
    prisma: {
      $transaction: mocks.transaction,
      user: {
        findUnique: authUserLookupMock(),
      },
      lead: {
        findMany: mocks.leadFindMany,
        count: mocks.leadCount,
        findFirst: mocks.leadFindFirst,
        update: mocks.leadUpdate,
        updateMany: mocks.leadUpdateMany,
        deleteMany: mocks.leadDeleteMany,
        groupBy: mocks.leadGroupBy,
      },
      leadContact: {
        count: mocks.leadContactCount,
      },
      leadNote: {
        findMany: mocks.leadNoteFindMany,
        create: mocks.leadNoteCreate,
      },
      activityLog: {
        findMany: mocks.activityFindMany,
        create: vi.fn(async () => ({ id: 'activity-1' })),
        createMany: vi.fn(async () => ({ count: 1 })),
      },
    },
  };
});

vi.mock('@dokanmela/core', async importOriginal => {
  const actual = await importOriginal<typeof import('@dokanmela/core')>();
  return {
    ...actual,
    cacheService: {
      get: mocks.cacheGet,
      set: mocks.cacheSet,
      del: mocks.cacheDel,
    },
  };
});

import { CACHE_KEYS } from '@dokanmela/core';
import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';

const USER_A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const LEAD_A_ID = '11111111-1111-4111-8111-111111111111';
const LEAD_B_ID = '22222222-2222-4222-8222-222222222222';

function cookieForUser(userId: string, role: Role = Role.MEMBER): string {
  const token = signAuthToken({
    id: userId,
    email: `${userId}@dokanmela.local`,
    name: `User ${userId}`,
    role,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe('Lead user-level data isolation & deletion endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.transaction.mockImplementation(async (ops: Promise<unknown>[]) =>
      Promise.all(ops)
    );
    mocks.leadFindMany.mockResolvedValue([]);
    mocks.leadCount.mockResolvedValue(0);
    mocks.leadFindFirst.mockResolvedValue(null);
    mocks.leadUpdateMany.mockResolvedValue({ count: 0 });
    mocks.leadDeleteMany.mockResolvedValue({ count: 0 });
    mocks.leadGroupBy.mockResolvedValue([]);
    mocks.leadContactCount.mockResolvedValue(0);
    mocks.leadNoteFindMany.mockResolvedValue([]);
    mocks.activityFindMany.mockResolvedValue([]);
    mocks.cacheGet.mockResolvedValue(null);
    mocks.cacheSet.mockResolvedValue(undefined);
    mocks.cacheDel.mockResolvedValue(undefined);
  });

  describe('GET /api/v1/leads', () => {
    it('always scopes lead queries to the authenticated user ID and ignores spoofed query params', async () => {
      mocks.leadFindMany.mockResolvedValue([
        {
          id: LEAD_A_ID,
          createdById: USER_A_ID,
          businessName: 'User A Shop',
        },
      ]);
      mocks.leadCount.mockResolvedValue(1);

      const res = await request(createApp())
        .get(`/api/v1/leads?createdById=${USER_B_ID}&userId=${USER_B_ID}`)
        .set('Cookie', cookieForUser(USER_A_ID));

      expect(res.status).toBe(200);
      expect(res.body.data.leads).toHaveLength(1);
      expect(mocks.leadFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [{ createdById: USER_A_ID }],
          },
        })
      );
      expect(mocks.leadCount).toHaveBeenCalledWith({
        where: {
          AND: [{ createdById: USER_A_ID }],
        },
      });
    });
  });

  describe('Single-lead access & mutations across users', () => {
    it('returns 404 when User B requests User A lead profile', async () => {
      mocks.leadFindFirst.mockResolvedValue(null);

      const res = await request(createApp())
        .get(`/api/v1/leads/${LEAD_A_ID}`)
        .set('Cookie', cookieForUser(USER_B_ID));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
      expect(mocks.leadFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: LEAD_A_ID, createdById: USER_B_ID },
        })
      );
    });

    it('returns 404 when User B attempts to update User A lead status', async () => {
      mocks.leadFindFirst.mockResolvedValue(null);

      const res = await request(createApp())
        .patch(`/api/v1/leads/${LEAD_A_ID}`)
        .set('Cookie', cookieForUser(USER_B_ID))
        .send({ status: LeadStatus.CONTACTED });

      expect(res.status).toBe(404);
      expect(mocks.leadUpdate).not.toHaveBeenCalled();
      expect(mocks.leadFindFirst).toHaveBeenCalledWith({
        where: { id: LEAD_A_ID, createdById: USER_B_ID },
        select: { id: true, status: true },
      });
    });

    it('returns 404 when User B accesses notes or activity of User A lead', async () => {
      mocks.leadFindFirst.mockResolvedValue(null);

      const [notesRes, createNoteRes, activityRes] = await Promise.all([
        request(createApp())
          .get(`/api/v1/leads/${LEAD_A_ID}/notes`)
          .set('Cookie', cookieForUser(USER_B_ID)),
        request(createApp())
          .post(`/api/v1/leads/${LEAD_A_ID}/notes`)
          .set('Cookie', cookieForUser(USER_B_ID))
          .send({ text: 'Unauthorized note' }),
        request(createApp())
          .get(`/api/v1/leads/${LEAD_A_ID}/activity`)
          .set('Cookie', cookieForUser(USER_B_ID)),
      ]);

      expect(notesRes.status).toBe(404);
      expect(createNoteRes.status).toBe(404);
      expect(activityRes.status).toBe(404);
      expect(mocks.leadNoteCreate).not.toHaveBeenCalled();
      expect(mocks.activityFindMany).not.toHaveBeenCalled();
    });

    it('scopes bulk status updates strictly to authenticated user leads', async () => {
      mocks.leadFindMany.mockResolvedValue([{ id: LEAD_B_ID }]);
      mocks.leadUpdateMany.mockResolvedValue({ count: 1 });

      const res = await request(createApp())
        .patch('/api/v1/leads/bulk')
        .set('Cookie', cookieForUser(USER_B_ID))
        .send({
          leadIds: [LEAD_A_ID, LEAD_B_ID],
          status: LeadStatus.REVIEWED,
        });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        updatedCount: 1,
        missingIds: [LEAD_A_ID],
      });
      expect(mocks.leadFindMany).toHaveBeenCalledWith({
        where: { id: { in: [LEAD_A_ID, LEAD_B_ID] }, createdById: USER_B_ID },
        select: { id: true },
      });
      expect(mocks.leadUpdateMany).toHaveBeenCalledWith({
        where: { id: { in: [LEAD_B_ID] }, createdById: USER_B_ID },
        data: { status: LeadStatus.REVIEWED },
      });
    });
  });

  describe('DELETE /api/v1/leads/:id', () => {
    it('deletes an individual lead owned by the authenticated user and invalidates analytics cache', async () => {
      mocks.leadDeleteMany.mockResolvedValue({ count: 1 });

      const res = await request(createApp())
        .delete(`/api/v1/leads/${LEAD_A_ID}`)
        .set('Cookie', cookieForUser(USER_A_ID));

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        deletedCount: 1,
        leadId: LEAD_A_ID,
      });
      expect(mocks.leadDeleteMany).toHaveBeenCalledWith({
        where: { id: LEAD_A_ID, createdById: USER_A_ID },
      });
      expect(mocks.cacheDel).toHaveBeenCalledWith(
        CACHE_KEYS.analyticsOverview(USER_A_ID)
      );
    });

    it('returns 404 when User B attempts to delete User A lead', async () => {
      mocks.leadDeleteMany.mockResolvedValue({ count: 0 });

      const res = await request(createApp())
        .delete(`/api/v1/leads/${LEAD_A_ID}`)
        .set('Cookie', cookieForUser(USER_B_ID));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
      expect(mocks.leadDeleteMany).toHaveBeenCalledWith({
        where: { id: LEAD_A_ID, createdById: USER_B_ID },
      });
      expect(mocks.cacheDel).not.toHaveBeenCalled();
    });

    it('rejects invalid UUID lead IDs with 400', async () => {
      const res = await request(createApp())
        .delete('/api/v1/leads/invalid-id')
        .set('Cookie', cookieForUser(USER_A_ID));

      expect(res.status).toBe(400);
      expect(mocks.leadDeleteMany).not.toHaveBeenCalled();
    });
  });

  describe('DELETE /api/v1/leads', () => {
    it('deletes all leads belonging strictly to the authenticated user even if body attempts to spoof another userId', async () => {
      mocks.leadDeleteMany.mockResolvedValue({ count: 14 });

      const res = await request(createApp())
        .delete('/api/v1/leads')
        .set('Cookie', cookieForUser(USER_A_ID))
        .send({ createdById: USER_B_ID, userId: USER_B_ID });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ deletedCount: 14 });
      expect(mocks.leadDeleteMany).toHaveBeenCalledWith({
        where: { createdById: USER_A_ID },
      });
      expect(mocks.cacheDel).toHaveBeenCalledWith(
        CACHE_KEYS.analyticsOverview(USER_A_ID)
      );
    });

    it('deletes only selected leadIds belonging to the authenticated user', async () => {
      mocks.leadDeleteMany.mockResolvedValue({ count: 1 });

      const res = await request(createApp())
        .delete('/api/v1/leads')
        .set('Cookie', cookieForUser(USER_B_ID))
        .send({ leadIds: [LEAD_A_ID, LEAD_B_ID, LEAD_B_ID] });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ deletedCount: 1 });
      expect(mocks.leadDeleteMany).toHaveBeenCalledWith({
        where: {
          id: { in: [LEAD_A_ID, LEAD_B_ID] },
          createdById: USER_B_ID,
        },
      });
    });

    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(createApp()).delete('/api/v1/leads');

      expect(res.status).toBe(401);
      expect(mocks.leadDeleteMany).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/analytics/overview', () => {
    it('computes overview strictly from the authenticated user leads and uses per-user cache keys', async () => {
      mocks.leadFindMany.mockResolvedValue([{ totalScore: 82 }]);
      mocks.leadCount.mockResolvedValue(1);
      mocks.leadContactCount.mockResolvedValue(1);
      mocks.leadGroupBy.mockResolvedValue([
        { category: 'Clothing', _count: { _all: 1 } },
      ]);

      const res = await request(createApp())
        .get('/api/v1/analytics/overview')
        .set('Cookie', cookieForUser(USER_A_ID));

      expect(res.status).toBe(200);
      expect(mocks.cacheGet).toHaveBeenCalledWith(
        CACHE_KEYS.analyticsOverview(USER_A_ID)
      );
      expect(mocks.leadFindMany).toHaveBeenCalledWith({
        where: { createdById: USER_A_ID },
        select: { totalScore: true },
      });
      expect(mocks.leadCount).toHaveBeenCalledWith({
        where: {
          createdById: USER_A_ID,
          websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
        },
      });
      expect(mocks.leadContactCount).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            lead: { createdById: USER_A_ID },
          }),
        })
      );
      expect(mocks.cacheSet).toHaveBeenCalledWith(
        CACHE_KEYS.analyticsOverview(USER_A_ID),
        expect.objectContaining({ totalLeads: 1 }),
        60
      );
    });
  });
});
