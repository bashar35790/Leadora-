import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import net from 'node:net';
import request from 'supertest';
import { Queue } from 'bullmq';
import { prisma } from '@dokanmela/db';
import {
  ContactType,
  LeadStatus,
  Role,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/shared';
import { createApp } from '../src/server.js';
import {
  AUTH_COOKIE_NAME,
  signAuthToken,
} from '../src/services/auth.service.js';
import {
  API_QUEUES,
  parseRedisConnectionOptions,
} from '../src/queues/index.js';

const databaseReady = process.env.__TEST_DATABASE_READY === 'true';

const LEAD_ID = 'c1111111-1111-4111-8111-111111111111';
const MISSING_LEAD_ID = 'c9999999-9999-4999-8999-999999999999';

const LEAD = {
  id: LEAD_ID,
  businessName: 'Rongdhonu Boutique',
  normalizedName: 'rongdhonu boutique',
  category: 'Clothing & Boutique',
  city: 'Dhaka',
  location: 'Dhanmondi, Dhaka',
  status: LeadStatus.NEW,
  websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
  totalScore: 0,
  facebookUrl: 'https://facebook.com/rongdhonu-qualify-test',
  normalizedPhone: '+8801799000111',
  hasActiveFacebook: true,
};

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

function redisTarget(): { host: string; port: number } {
  try {
    const parsed = new URL(process.env.REDIS_URL || 'redis://localhost:6379');
    return {
      host: parsed.hostname || 'localhost',
      port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    };
  } catch {
    return { host: 'localhost', port: 6379 };
  }
}

function isRedisReachable(): Promise<boolean> {
  const { host, port } = redisTarget();

  return new Promise(resolve => {
    const socket = net.connect({ host, port });

    const finish = (reachable: boolean): void => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(reachable);
    };

    socket.setTimeout(1_000);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

const redisReady = await isRedisReachable();

describe.skipIf(!databaseReady || !redisReady)(
  'Lead re-qualification endpoint (asynchronous)',
  () => {
    const queuedJobIds = new Set<string>();
    let queue: Queue | null = null;

    beforeAll(async () => {
      queue = new Queue(API_QUEUES.QUALIFICATION, {
        connection: parseRedisConnectionOptions(),
      });

      await prisma.lead.deleteMany();

      await prisma.lead.create({
        data: {
          ...LEAD,
          contacts: {
            create: [
              {
                type: ContactType.PHONE,
                value: LEAD.normalizedPhone,
                verificationStatus: VerificationStatus.VERIFIED,
                sourceUrl: LEAD.facebookUrl,
              },
              {
                type: ContactType.EMAIL,
                value: 'hello@rongdhonu.test',
                verificationStatus: VerificationStatus.VERIFIED,
                sourceUrl: LEAD.facebookUrl,
              },
            ],
          },
          sources: {
            create: {
              provider: 'META_GRAPH',
              externalId: 'page-rongdhonu',
              sourceUrl: LEAD.facebookUrl,
              metadata: {
                pageName: 'Rongdhonu Boutique',
                about:
                  'New collection of panjabi and sharee. Order online with cash on delivery.',
              },
            },
          },
        },
      });
    });

    afterAll(async () => {
      if (queue) {
        for (const jobId of queuedJobIds) {
          try {
            await queue.remove(jobId);
          } catch {
            // The job may already have been processed or removed.
          }
        }
        await queue.close();
      }

      await prisma.lead.deleteMany({ where: { id: LEAD_ID } });
      await prisma.$disconnect();
    });

    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(createApp()).post(
        `/api/v1/leads/${LEAD_ID}/qualify`
      );

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
    });

    it('rejects an invalid lead ID with 400', async () => {
      const res = await request(createApp())
        .post('/api/v1/leads/not-a-uuid/qualify')
        .set('Cookie', authCookie());

      expect(res.status).toBe(400);
    });

    it('rejects an unsupported outreach language with 400', async () => {
      const res = await request(createApp())
        .post(`/api/v1/leads/${LEAD_ID}/qualify`)
        .set('Cookie', authCookie())
        .send({ outreachLanguage: 'fr' });

      expect(res.status).toBe(400);
    });

    it('returns 404 for an unknown lead', async () => {
      const res = await request(createApp())
        .post(`/api/v1/leads/${MISSING_LEAD_ID}/qualify`)
        .set('Cookie', authCookie());

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
    });

    it('returns 202 Accepted and enqueues the qualification job', async () => {
      const res = await request(createApp())
        .post(`/api/v1/leads/${LEAD_ID}/qualify`)
        .set('Cookie', authCookie())
        .send({ outreachLanguage: 'en', force: true });

      expect(res.status).toBe(202);
      expect(res.body).toEqual({
        success: true,
        data: {
          jobId: `qualify-${LEAD_ID}`,
          status: 'QUEUED',
        },
      });

      queuedJobIds.add(res.body.data.jobId);

      const job = await queue?.getJob(res.body.data.jobId);
      expect(job?.data).toMatchObject({
        leadId: LEAD_ID,
        outreachLanguage: 'en',
        force: true,
        requestedBy: 'member-1',
      });
    });

    it('deduplicates repeat requests with the same deterministic job ID', async () => {
      const res = await request(createApp())
        .post(`/api/v1/leads/${LEAD_ID}/qualify`)
        .set('Cookie', authCookie(Role.ADMIN));

      expect(res.status).toBe(202);
      expect(res.body.data.jobId).toBe(`qualify-${LEAD_ID}`);

      queuedJobIds.add(res.body.data.jobId);

      const counts = await queue?.getJobCounts('waiting', 'active');
      expect((counts?.waiting ?? 0) + (counts?.active ?? 0)).toBe(1);
    });
  }
);
