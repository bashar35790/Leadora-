import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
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

const FACEBOOK_EVIDENCE =
  'New collection of panjabi, saree and kurti for the Eid season. Order online with cash on delivery.';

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

describe.skipIf(!databaseReady)('Lead re-qualification endpoint', () => {
  beforeAll(async () => {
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
              about: FACEBOOK_EVIDENCE,
            },
          },
        },
      },
    });
  });

  afterAll(async () => {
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

  it('qualifies the lead and recalculates the deterministic score', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    const { qualification, lead, scoreBreakdown, skipped, evidenceHash } =
      res.body.data;

    expect(skipped).toBe(false);
    expect(evidenceHash).toMatch(/^[0-9a-f]{64}$/);

    expect(qualification.businessSummary).toContain('Rongdhonu Boutique');
    expect(qualification.hasProductShowcase).toBe(true);
    expect(qualification.productEvidenceSnippet).toBeTruthy();
    expect(qualification.hasOnlineOrdering).toBe(true);
    expect(qualification.orderingEvidenceSnippet).toBeTruthy();
    expect(qualification.outreachLanguage).toBe('bn');
    expect(qualification.evidenceHash).toBe(evidenceHash);

    // Facebook 20 + no website 30 + phone 15 + email 15 + products 10 + ordering 10
    expect(scoreBreakdown).toMatchObject({
      activeFacebookScore: 20,
      noWebsiteScore: 30,
      phoneAvailableScore: 15,
      emailAvailableScore: 15,
      productActivityScore: 10,
      onlineOrderingScore: 10,
      totalScore: 100,
    });
    expect(lead.totalScore).toBe(100);
    expect(lead.aiQualification.businessSummary).toBe(
      qualification.businessSummary
    );

    const persisted = await prisma.lead.findUnique({
      where: { id: LEAD_ID },
      include: { aiQualification: true, scoreBreakdown: true },
    });

    expect(persisted?.totalScore).toBe(100);
    expect(persisted?.aiQualification?.evidenceHash).toBe(evidenceHash);
    expect(persisted?.scoreBreakdown?.totalScore).toBe(100);
  });

  it('skips the model call when the evidence is unchanged', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.skipped).toBe(true);
    expect(res.body.data.qualification.hasProductShowcase).toBe(true);
    expect(res.body.data.lead.totalScore).toBe(100);
  });

  it('honours an explicit outreach language and admin access', async () => {
    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie(Role.ADMIN))
      .send({ outreachLanguage: 'en', force: true });

    expect(res.status).toBe(200);
    expect(res.body.data.skipped).toBe(false);
    expect(res.body.data.qualification.outreachLanguage).toBe('en');
    expect(res.body.data.lead.totalScore).toBe(100);
  });

  it('re-qualifies when the public evidence changes', async () => {
    const previousHash = (
      await prisma.aiQualification.findUnique({ where: { leadId: LEAD_ID } })
    )?.evidenceHash;

    await prisma.leadSource.updateMany({
      where: { leadId: LEAD_ID },
      data: {
        metadata: {
          pageName: 'Rongdhonu Boutique',
          about: `${FACEBOOK_EVIDENCE} Now accepting wholesale orders.`,
        },
      },
    });

    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.skipped).toBe(false);
    expect(res.body.data.evidenceHash).not.toBe(previousHash);
    expect(res.body.data.lead.totalScore).toBe(100);
  });
});
