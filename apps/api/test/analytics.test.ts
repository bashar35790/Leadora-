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

const LEAD_IDS = [
  'd1111111-1111-4111-8111-111111111111',
  'd2222222-2222-4222-8222-222222222222',
  'd3333333-3333-4333-8333-333333333333',
  'd4444444-4444-4444-8444-444444444444',
  'd5555555-5555-4555-8555-555555555555',
];

const [LEAD_ONE, LEAD_TWO, LEAD_THREE, LEAD_FOUR, LEAD_FIVE] = LEAD_IDS;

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

describe.skipIf(!databaseReady)('Analytics overview endpoint', () => {
  beforeAll(async () => {
    await prisma.lead.deleteMany();

    const baseLead = {
      normalizedName: 'analytics lead',
      city: 'Dhaka',
      location: 'Dhaka, Bangladesh',
      status: LeadStatus.NEW,
    };

    await prisma.lead.createMany({
      data: [
        {
          id: LEAD_ONE,
          businessName: 'Analytics Lead One',
          category: 'Clothing & Boutique',
          websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
          totalScore: 95,
          ...baseLead,
        },
        {
          id: LEAD_TWO,
          businessName: 'Analytics Lead Two',
          category: 'Cosmetics & Skincare',
          websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
          totalScore: 80,
          ...baseLead,
        },
        {
          id: LEAD_THREE,
          businessName: 'Analytics Lead Three',
          category: 'Clothing & Boutique',
          websiteStatus: WebsiteStatus.UNKNOWN,
          totalScore: 70,
          ...baseLead,
        },
        {
          id: LEAD_FOUR,
          businessName: 'Analytics Lead Four',
          category: 'Shoes & Footwear',
          websiteStatus: WebsiteStatus.HAS_WEBSITE,
          totalScore: 45,
          ...baseLead,
        },
        {
          id: LEAD_FIVE,
          businessName: 'Analytics Lead Five',
          category: 'Gifts & Souvenirs',
          websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
          totalScore: 10,
          ...baseLead,
        },
      ],
    });

    await prisma.leadContact.createMany({
      data: [
        {
          leadId: LEAD_ONE,
          type: ContactType.PHONE,
          value: '+8801700000011',
          verificationStatus: VerificationStatus.VERIFIED,
          sourceUrl: 'https://example.com/lead-one',
        },
        {
          leadId: LEAD_ONE,
          type: ContactType.EMAIL,
          value: 'lead.one@example.com',
          verificationStatus: VerificationStatus.VERIFIED,
          sourceUrl: 'https://example.com/lead-one',
        },
        {
          leadId: LEAD_TWO,
          type: ContactType.PHONE,
          value: '+8801700000022',
          verificationStatus: VerificationStatus.VERIFIED,
          sourceUrl: 'https://example.com/lead-two',
        },
        {
          leadId: LEAD_THREE,
          type: ContactType.PHONE,
          value: '+8801700000033',
          verificationStatus: VerificationStatus.UNVERIFIED,
          sourceUrl: 'https://example.com/lead-three',
        },
        {
          leadId: LEAD_FOUR,
          type: ContactType.PHONE,
          value: '+8801700000044',
          verificationStatus: VerificationStatus.INVALID,
          sourceUrl: 'https://example.com/lead-four',
        },
        {
          leadId: LEAD_FIVE,
          type: ContactType.PHONE,
          value: '+8801700000055',
          verificationStatus: VerificationStatus.NOT_FOUND,
          sourceUrl: 'https://example.com/lead-five',
        },
      ],
    });
  });

  afterAll(async () => {
    await prisma.lead.deleteMany({ where: { id: { in: LEAD_IDS } } });
    await prisma.$disconnect();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(createApp()).get('/api/v1/analytics/overview');

    expect(res.status).toBe(401);
  });

  it('returns the KPI counts', async () => {
    const res = await request(createApp())
      .get('/api/v1/analytics/overview')
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toMatchObject({
      totalLeads: 5,
      noWebsiteLeads: 3,
      verifiedPhones: 2,
      highPotentialLeads: 2,
      highPotentialThreshold: 75,
    });
  });

  it('returns the score distribution histogram', async () => {
    const res = await request(createApp())
      .get('/api/v1/analytics/overview')
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.scoreDistribution).toEqual([
      { bucket: '0-24', min: 0, max: 24, count: 1 },
      { bucket: '25-49', min: 25, max: 49, count: 1 },
      { bucket: '50-74', min: 50, max: 74, count: 1 },
      { bucket: '75-100', min: 75, max: 100, count: 2 },
    ]);
  });

  it('returns the category breakdown sorted by count then name', async () => {
    const res = await request(createApp())
      .get('/api/v1/analytics/overview')
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.categoryBreakdown).toEqual([
      { category: 'Clothing & Boutique', count: 2 },
      { category: 'Cosmetics & Skincare', count: 1 },
      { category: 'Gifts & Souvenirs', count: 1 },
      { category: 'Shoes & Footwear', count: 1 },
    ]);
  });

  it('allows ADMIN access', async () => {
    const res = await request(createApp())
      .get('/api/v1/analytics/overview')
      .set('Cookie', authCookie(Role.ADMIN));

    expect(res.status).toBe(200);
    expect(res.body.data.totalLeads).toBe(5);
  });

  it('returns zeroed metrics when there are no leads', async () => {
    await prisma.lead.deleteMany();

    const res = await request(createApp())
      .get('/api/v1/analytics/overview')
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      totalLeads: 0,
      noWebsiteLeads: 0,
      verifiedPhones: 0,
      highPotentialLeads: 0,
    });
    expect(
      res.body.data.scoreDistribution.map(
        (bucket: { count: number }) => bucket.count
      )
    ).toEqual([0, 0, 0, 0]);
    expect(res.body.data.categoryBreakdown).toEqual([]);
  });
});
