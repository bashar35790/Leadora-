import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { prisma } from '@dokanmela/db';
import { LeadStatus, Role, WebsiteStatus } from '@dokanmela/shared';
import { createApp } from '../src/server.js';
import {
  AUTH_COOKIE_NAME,
  signAuthToken,
} from '../src/services/auth.service.js';

const databaseReady = process.env.__TEST_DATABASE_READY === 'true';

const LEADS = [
  {
    id: 'b1111111-1111-4111-8111-111111111111',
    businessName: 'Bulk Update Lead One',
    normalizedName: 'bulk update lead one',
    category: 'Clothing & Boutique',
    city: 'Dhaka',
    location: 'Dhanmondi, Dhaka',
    status: LeadStatus.NEW,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    totalScore: 88,
  },
  {
    id: 'b2222222-2222-4222-8222-222222222222',
    businessName: 'Bulk Update Lead Two',
    normalizedName: 'bulk update lead two',
    category: 'Cosmetics & Skincare',
    city: 'Chattogram',
    location: 'GEC Circle, Chattogram',
    status: LeadStatus.NEW,
    websiteStatus: WebsiteStatus.UNKNOWN,
    totalScore: 76,
  },
  {
    id: 'b3333333-3333-4333-8333-333333333333',
    businessName: 'Bulk Update Lead Three',
    normalizedName: 'bulk update lead three',
    category: 'Gifts & Souvenirs',
    city: 'Sylhet',
    location: 'Zindabazar, Sylhet',
    status: LeadStatus.NEW,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    totalScore: 64,
  },
] as const;

const LEAD_IDS = LEADS.map(lead => lead.id);
const MISSING_ID = 'b9999999-9999-4999-8999-999999999999';

function authCookie(role: Role): string {
  const token = signAuthToken({
    id: role === Role.ADMIN ? 'admin-1' : 'member-1',
    email:
      role === Role.ADMIN ? 'admin@dokanmela.local' : 'member@dokanmela.local',
    name: role === Role.ADMIN ? 'Admin' : 'Member',
    role,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe.skipIf(!databaseReady)('Lead status update endpoints', () => {
  beforeAll(async () => {
    await prisma.lead.deleteMany();

    for (const lead of LEADS) {
      await prisma.lead.create({ data: { ...lead } });
    }
  });

  beforeEach(async () => {
    await prisma.lead.updateMany({
      where: { id: { in: LEAD_IDS } },
      data: { status: LeadStatus.NEW },
    });
  });

  afterAll(async () => {
    await prisma.lead.deleteMany({ where: { id: { in: LEAD_IDS } } });
    await prisma.$disconnect();
  });

  it('rejects unauthenticated single updates with 401', async () => {
    const res = await request(createApp())
      .patch(`/api/v1/leads/${LEADS[0].id}`)
      .send({ status: LeadStatus.REVIEWED });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('rejects unauthenticated bulk updates with 401', async () => {
    const res = await request(createApp())
      .patch('/api/v1/leads/bulk')
      .send({ leadIds: LEAD_IDS, status: LeadStatus.REVIEWED });

    expect(res.status).toBe(401);
  });

  it('lets a MEMBER update a single lead status and persists it', async () => {
    const res = await request(createApp())
      .patch(`/api/v1/leads/${LEADS[0].id}`)
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ status: LeadStatus.INTERESTED });

    expect(res.status).toBe(200);
    expect(res.body.data.lead.status).toBe(LeadStatus.INTERESTED);

    const persisted = await prisma.lead.findUnique({
      where: { id: LEADS[0].id },
    });
    expect(persisted?.status).toBe(LeadStatus.INTERESTED);
  });

  it('lets an ADMIN update a single lead status', async () => {
    const res = await request(createApp())
      .patch(`/api/v1/leads/${LEADS[1].id}`)
      .set('Cookie', authCookie(Role.ADMIN))
      .send({ status: LeadStatus.CONTACTED });

    expect(res.status).toBe(200);
    expect(res.body.data.lead.status).toBe(LeadStatus.CONTACTED);
  });

  it('returns 404 when updating an unknown lead', async () => {
    const res = await request(createApp())
      .patch(`/api/v1/leads/${MISSING_ID}`)
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ status: LeadStatus.REVIEWED });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('returns 400 for a malformed lead id', async () => {
    const res = await request(createApp())
      .patch('/api/v1/leads/not-a-uuid')
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ status: LeadStatus.REVIEWED });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 for an invalid status value', async () => {
    const res = await request(createApp())
      .patch(`/api/v1/leads/${LEADS[0].id}`)
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ status: 'NOT_A_STATUS' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('lets a MEMBER bulk update statuses and persists them', async () => {
    const res = await request(createApp())
      .patch('/api/v1/leads/bulk')
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ leadIds: LEAD_IDS, status: LeadStatus.CONTACTED });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      status: LeadStatus.CONTACTED,
      requestedCount: 3,
      updatedCount: 3,
      missingIds: [],
    });

    const persisted = await prisma.lead.findMany({
      where: { id: { in: LEAD_IDS } },
      select: { status: true },
    });
    expect(persisted).toHaveLength(3);
    expect(persisted.every(lead => lead.status === LeadStatus.CONTACTED)).toBe(
      true
    );
  });

  it('updates existing leads and reports missing ids in a bulk update', async () => {
    const res = await request(createApp())
      .patch('/api/v1/leads/bulk')
      .set('Cookie', authCookie(Role.ADMIN))
      .send({
        leadIds: [LEADS[0].id, MISSING_ID],
        status: LeadStatus.INTERESTED,
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      requestedCount: 2,
      updatedCount: 1,
      missingIds: [MISSING_ID],
    });

    const updated = await prisma.lead.findUnique({
      where: { id: LEADS[0].id },
    });
    expect(updated?.status).toBe(LeadStatus.INTERESTED);

    const untouched = await prisma.lead.findUnique({
      where: { id: LEADS[1].id },
    });
    expect(untouched?.status).toBe(LeadStatus.NEW);
  });

  it('rejects an empty bulk lead id array with 400', async () => {
    const res = await request(createApp())
      .patch('/api/v1/leads/bulk')
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ leadIds: [], status: LeadStatus.REVIEWED });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects malformed bulk lead ids with 400', async () => {
    const res = await request(createApp())
      .patch('/api/v1/leads/bulk')
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ leadIds: ['not-a-uuid'], status: LeadStatus.REVIEWED });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a bulk update with an invalid status with 400', async () => {
    const res = await request(createApp())
      .patch('/api/v1/leads/bulk')
      .set('Cookie', authCookie(Role.MEMBER))
      .send({ leadIds: LEAD_IDS, status: 'INVALID' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
