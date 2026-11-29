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

const USER_ID = 'c1111111-1111-4111-8111-111111111111';
const LEAD_ID = 'c2222222-2222-4222-8222-222222222222';
const OTHER_LEAD_ID = 'c3333333-3333-4333-8333-333333333333';
const MISSING_ID = 'c9999999-9999-4999-8999-999999999999';

function authCookie(role: Role = Role.MEMBER): string {
  const token = signAuthToken({
    id: USER_ID,
    email: 'notes.member@dokanmela.local',
    name: 'Notes Member',
    role,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe.skipIf(!databaseReady)('Lead notes and activity endpoints', () => {
  beforeAll(async () => {
    await prisma.activityLog.deleteMany();
    await prisma.lead.deleteMany();
    await prisma.user.deleteMany();

    await prisma.user.create({
      data: {
        id: USER_ID,
        email: 'notes.member@dokanmela.local',
        name: 'Notes Member',
        passwordHash: 'not-used-in-tests',
        role: Role.MEMBER,
      },
    });

    const baseLead = {
      normalizedName: 'notes lead',
      category: 'Clothing & Boutique',
      city: 'Dhaka',
      location: 'Dhanmondi, Dhaka',
      status: LeadStatus.NEW,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
      totalScore: 50,
    };

    await prisma.lead.create({
      data: { id: LEAD_ID, businessName: 'Notes Lead', ...baseLead },
    });
    await prisma.lead.create({
      data: { id: OTHER_LEAD_ID, businessName: 'Other Lead', ...baseLead },
    });

    await prisma.activityLog.createMany({
      data: [
        {
          userId: USER_ID,
          action: 'LEAD_CREATED',
          entityType: 'LEAD',
          entityId: LEAD_ID,
          createdAt: new Date('2026-01-01T10:00:00Z'),
        },
        {
          userId: USER_ID,
          action: 'STATUS_UPDATED',
          entityType: 'LEAD',
          entityId: LEAD_ID,
          metadata: { from: 'NEW', to: 'REVIEWED' },
          createdAt: new Date('2026-01-01T11:00:00Z'),
        },
        {
          action: 'LEAD_QUALIFIED',
          entityType: 'LEAD',
          entityId: LEAD_ID,
          createdAt: new Date('2026-01-01T12:00:00Z'),
        },
        {
          action: 'LEAD_CREATED',
          entityType: 'LEAD',
          entityId: OTHER_LEAD_ID,
          createdAt: new Date('2026-01-01T13:00:00Z'),
        },
        {
          action: 'JOB_RUN',
          entityType: 'SEARCH_JOB',
          entityId: LEAD_ID,
          createdAt: new Date('2026-01-01T14:00:00Z'),
        },
      ],
    });
  });

  beforeEach(async () => {
    await prisma.leadNote.deleteMany({ where: { leadId: LEAD_ID } });
  });

  afterAll(async () => {
    await prisma.activityLog.deleteMany();
    await prisma.lead.deleteMany({
      where: { id: { in: [LEAD_ID, OTHER_LEAD_ID] } },
    });
    await prisma.user.deleteMany({ where: { id: USER_ID } });
    await prisma.$disconnect();
  });

  it('rejects unauthenticated note reads with 401', async () => {
    const res = await request(createApp()).get(
      `/api/v1/leads/${LEAD_ID}/notes`
    );

    expect(res.status).toBe(401);
  });

  it('rejects unauthenticated note creation with 401', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/notes`)
      .send({ text: 'Should not be created' });

    expect(res.status).toBe(401);
  });

  it('rejects unauthenticated activity reads with 401', async () => {
    const res = await request(createApp()).get(
      `/api/v1/leads/${LEAD_ID}/activity`
    );

    expect(res.status).toBe(401);
  });

  it('creates a note and returns it in a subsequent GET', async () => {
    const createRes = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/notes`)
      .set('Cookie', authCookie())
      .send({ text: 'Followed up with owner on WhatsApp.' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.note).toMatchObject({
      leadId: LEAD_ID,
      userId: USER_ID,
      text: 'Followed up with owner on WhatsApp.',
    });
    expect(createRes.body.data.note.user.email).toBe(
      'notes.member@dokanmela.local'
    );

    const listRes = await request(createApp())
      .get(`/api/v1/leads/${LEAD_ID}/notes`)
      .set('Cookie', authCookie());

    expect(listRes.status).toBe(200);
    expect(listRes.body.data.notes).toHaveLength(1);
    expect(listRes.body.data.notes[0].text).toBe(
      'Followed up with owner on WhatsApp.'
    );
    expect(listRes.body.data.notes[0].user.id).toBe(USER_ID);
  });

  it('returns notes newest first', async () => {
    await prisma.leadNote.createMany({
      data: [
        {
          leadId: LEAD_ID,
          userId: USER_ID,
          text: 'Older note',
          createdAt: new Date('2026-01-01T00:00:00Z'),
        },
        {
          leadId: LEAD_ID,
          userId: USER_ID,
          text: 'Newer note',
          createdAt: new Date('2026-01-02T00:00:00Z'),
        },
      ],
    });

    const res = await request(createApp())
      .get(`/api/v1/leads/${LEAD_ID}/notes`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(
      res.body.data.notes.map((note: { text: string }) => note.text)
    ).toEqual(['Newer note', 'Older note']);
  });

  it('rejects an empty note with 400', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/notes`)
      .set('Cookie', authCookie())
      .send({ text: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 for notes on an unknown lead', async () => {
    const res = await request(createApp())
      .get(`/api/v1/leads/${MISSING_ID}/notes`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('returns 404 when creating a note on an unknown lead', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${MISSING_ID}/notes`)
      .set('Cookie', authCookie())
      .send({ text: 'Orphan note' });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('returns 400 for a malformed lead id on notes', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads/not-a-uuid/notes')
      .set('Cookie', authCookie());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns the lead activity trail in chronological order', async () => {
    const res = await request(createApp())
      .get(`/api/v1/leads/${LEAD_ID}/activity`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(
      res.body.data.activities.map(
        (activity: { action: string }) => activity.action
      )
    ).toEqual(['LEAD_CREATED', 'STATUS_UPDATED', 'LEAD_QUALIFIED']);
    expect(res.body.data.activities[0].user.id).toBe(USER_ID);
    expect(res.body.data.activities[1].metadata).toEqual({
      from: 'NEW',
      to: 'REVIEWED',
    });
    expect(res.body.data.activities[2].user).toBeNull();
  });

  it('returns 404 for activity on an unknown lead', async () => {
    const res = await request(createApp())
      .get(`/api/v1/leads/${MISSING_ID}/activity`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('returns 400 for a malformed lead id on activity', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads/not-a-uuid/activity')
      .set('Cookie', authCookie());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
