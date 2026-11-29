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

const LEADS = {
  aarong: {
    id: '11111111-1111-4111-8111-111111111111',
    businessName: 'Aarong Boutique',
    normalizedName: 'aarong boutique',
    category: 'Clothing & Boutique',
    city: 'Dhaka',
    location: 'Dhanmondi, Dhaka',
    status: LeadStatus.NEW,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    totalScore: 95,
    facebookUrl: 'https://facebook.com/aarong-test',
    normalizedPhone: '+8801700000001',
    hasActiveFacebook: true,
  },
  maya: {
    id: '22222222-2222-4222-8222-222222222222',
    businessName: 'Maya Cosmetics',
    normalizedName: 'maya cosmetics',
    category: 'Cosmetics & Skincare',
    city: 'Chattogram',
    location: 'GEC Circle, Chattogram',
    status: LeadStatus.REVIEWED,
    websiteStatus: WebsiteStatus.UNKNOWN,
    totalScore: 80,
    facebookUrl: 'https://facebook.com/maya-test',
    normalizedPhone: '+8801700000002',
    hasActiveFacebook: true,
  },
  royal: {
    id: '33333333-3333-4333-8333-333333333333',
    businessName: 'Royal Footwear',
    normalizedName: 'royal footwear',
    category: 'Shoes & Footwear',
    city: 'Dhaka',
    location: 'Elephant Road, Dhaka',
    status: LeadStatus.CONTACTED,
    websiteStatus: WebsiteStatus.HAS_WEBSITE,
    totalScore: 45,
    facebookUrl: 'https://facebook.com/royal-test',
    websiteUrl: 'https://royalfootwear.test',
    normalizedDomain: 'royalfootwear.test',
    normalizedPhone: '+8801700000003',
    hasActiveFacebook: true,
  },
  pakhir: {
    id: '44444444-4444-4444-8444-444444444444',
    businessName: 'Pakhir Basa Gifts',
    normalizedName: 'pakhir basa gifts',
    category: 'Gifts & Souvenirs',
    city: 'Sylhet',
    location: 'Zindabazar, Sylhet',
    status: LeadStatus.NEW,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    totalScore: 70,
    facebookUrl: 'https://facebook.com/pakhir-test',
    normalizedPhone: '+8801700000004',
    hasActiveFacebook: true,
  },
} as const;

const LEAD_IDS = Object.values(LEADS).map(lead => lead.id);

function authCookie(): string {
  const token = signAuthToken({
    id: 'member-1',
    email: 'member@dokanmela.local',
    name: 'Sales Member',
    role: Role.MEMBER,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe.skipIf(!databaseReady)('Lead list and detail endpoints', () => {
  beforeAll(async () => {
    await prisma.lead.deleteMany();

    for (const lead of Object.values(LEADS)) {
      await prisma.lead.create({ data: { ...lead } });
    }

    await prisma.leadScore.create({
      data: {
        leadId: LEADS.aarong.id,
        activeFacebookScore: 20,
        noWebsiteScore: 30,
        phoneAvailableScore: 15,
        emailAvailableScore: 15,
        productActivityScore: 10,
        onlineOrderingScore: 5,
        totalScore: 95,
      },
    });

    await prisma.aiQualification.create({
      data: {
        leadId: LEADS.aarong.id,
        businessSummary: 'Aarong is a boutique selling handcrafted sarees.',
        identifiedProducts: ['Jamdani Saree'],
        hasProductShowcase: true,
        productEvidenceSnippet: 'Weekly live sessions.',
        hasOnlineOrdering: true,
        orderingEvidenceSnippet: 'Orders via inbox.',
        dokanMelaFitPitch: 'High inbox order volume.',
        recommendedOutreach: 'Launch your own storefront.',
        outreachLanguage: 'bn',
      },
    });

    await prisma.leadContact.create({
      data: {
        leadId: LEADS.aarong.id,
        type: ContactType.PHONE,
        value: LEADS.aarong.normalizedPhone,
        verificationStatus: VerificationStatus.VERIFIED,
        sourceUrl: LEADS.aarong.facebookUrl,
      },
    });

    await prisma.leadSource.create({
      data: {
        leadId: LEADS.aarong.id,
        provider: 'GOOGLE_PLACES',
        externalId: 'place-aarong',
        sourceUrl: 'https://maps.google.com/aarong',
      },
    });
  });

  afterAll(async () => {
    await prisma.lead.deleteMany({ where: { id: { in: LEAD_IDS } } });
    await prisma.$disconnect();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(createApp()).get('/api/v1/leads');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns paginated leads sorted by score descending by default', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads')
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.leads).toHaveLength(4);
    expect(res.body.data.leads.map((lead: { id: string }) => lead.id)).toEqual([
      LEADS.aarong.id,
      LEADS.maya.id,
      LEADS.pakhir.id,
      LEADS.royal.id,
    ]);
    expect(res.body.data.pagination).toMatchObject({
      total: 4,
      page: 1,
      limit: 25,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    });
  });

  it('sorts ascending when requested', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads')
      .query({ sortBy: 'totalScore', sortOrder: 'asc' })
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.leads[0].id).toBe(LEADS.royal.id);
  });

  it('paginates results', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads')
      .query({ page: 2, limit: 2 })
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.leads).toHaveLength(2);
    expect(res.body.data.pagination).toMatchObject({
      total: 4,
      page: 2,
      limit: 2,
      totalPages: 2,
      hasNextPage: false,
      hasPrevPage: true,
    });
  });

  it('filters by category and city (case-insensitive)', async () => {
    const byCategory = await request(createApp())
      .get('/api/v1/leads')
      .query({ category: 'clothing & boutique' })
      .set('Cookie', authCookie());

    expect(byCategory.status).toBe(200);
    expect(byCategory.body.data.leads).toHaveLength(1);
    expect(byCategory.body.data.leads[0].id).toBe(LEADS.aarong.id);

    const byCity = await request(createApp())
      .get('/api/v1/leads')
      .query({ city: 'dhaka' })
      .set('Cookie', authCookie());

    expect(byCity.status).toBe(200);
    expect(
      byCity.body.data.leads.map((lead: { id: string }) => lead.id).sort()
    ).toEqual([LEADS.aarong.id, LEADS.royal.id].sort());
  });

  it('filters by minimum score', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads')
      .query({ minScore: 90 })
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.leads).toHaveLength(1);
    expect(res.body.data.leads[0].id).toBe(LEADS.aarong.id);
  });

  it('filters by website status and expands to UNKNOWN when requested', async () => {
    const noWebsite = await request(createApp())
      .get('/api/v1/leads')
      .query({ websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND })
      .set('Cookie', authCookie());

    expect(noWebsite.status).toBe(200);
    expect(noWebsite.body.data.leads).toHaveLength(2);

    const withUnknown = await request(createApp())
      .get('/api/v1/leads')
      .query({
        websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
        includeUnknown: 'true',
      })
      .set('Cookie', authCookie());

    expect(withUnknown.status).toBe(200);
    expect(
      withUnknown.body.data.leads.map(
        (lead: { websiteStatus: WebsiteStatus }) => lead.websiteStatus
      )
    ).toEqual(
      expect.arrayContaining([
        WebsiteStatus.NO_WEBSITE_FOUND,
        WebsiteStatus.UNKNOWN,
      ])
    );
    expect(withUnknown.body.data.leads).toHaveLength(3);
  });

  it('does not treat includeUnknown=false as true', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads')
      .query({
        websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
        includeUnknown: 'false',
      })
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.leads).toHaveLength(2);
  });

  it('searches across business details', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads')
      .query({ search: 'aarong' })
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.leads).toHaveLength(1);
    expect(res.body.data.leads[0].id).toBe(LEADS.aarong.id);
  });

  it('returns a complete lead profile for a valid id', async () => {
    const res = await request(createApp())
      .get(`/api/v1/leads/${LEADS.aarong.id}`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.lead.id).toBe(LEADS.aarong.id);
    expect(res.body.data.lead.contacts).toHaveLength(1);
    expect(res.body.data.lead.contacts[0]).toMatchObject({
      type: ContactType.PHONE,
      verificationStatus: VerificationStatus.VERIFIED,
    });
    expect(res.body.data.lead.sources).toHaveLength(1);
    expect(res.body.data.lead.sources[0].provider).toBe('GOOGLE_PLACES');
    expect(res.body.data.lead.scoreBreakdown.totalScore).toBe(95);
    expect(res.body.data.lead.aiQualification.businessSummary).toBe(
      'Aarong is a boutique selling handcrafted sarees.'
    );
    expect(res.body.data.lead.notes).toEqual([]);
  });

  it('returns 404 for an unknown lead id', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads/99999999-9999-4999-8999-999999999999')
      .set('Cookie', authCookie());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('returns 400 for a malformed lead id', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads/not-a-uuid')
      .set('Cookie', authCookie());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 400 for invalid query parameters', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads')
      .query({ page: 0 })
      .set('Cookie', authCookie());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
