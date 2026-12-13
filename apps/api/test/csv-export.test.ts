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
import { CSV_EXPORT_HEADERS } from '../src/controllers/csv-export.controller.js';

const databaseReady = process.env.__TEST_DATABASE_READY === 'true';

const EXPORT_LEADS = {
  high: {
    id: 'a1111111-1111-4111-8111-111111111111',
    businessName: '=Formula Boutique',
    normalizedName: 'formula boutique',
    category: 'Clothing & Boutique',
    city: 'Dhaka',
    location: 'Dhanmondi, Dhaka',
    status: LeadStatus.NEW,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    totalScore: 88,
    facebookUrl: 'https://facebook.com/formula-export-test',
    normalizedPhone: '+8801799000011',
    hasActiveFacebook: true,
  },
  low: {
    id: 'a2222222-2222-4222-8222-222222222222',
    businessName: 'Low Score Shop',
    normalizedName: 'low score shop',
    category: 'Shoes & Footwear',
    city: 'Dhaka',
    location: 'Mirpur, Dhaka',
    status: LeadStatus.REVIEWED,
    websiteStatus: WebsiteStatus.HAS_WEBSITE,
    totalScore: 40,
    facebookUrl: 'https://facebook.com/low-export-test',
    websiteUrl: 'https://lowscore.test',
    normalizedDomain: 'lowscore.test',
    normalizedPhone: '+8801799000022',
    hasActiveFacebook: true,
  },
} as const;

const EXPORT_LEAD_IDS = Object.values(EXPORT_LEADS).map(l => l.id);

function memberCookie(): string {
  const token = signAuthToken({
    id: 'export-member-1',
    email: 'export-member@dokanmela.local',
    name: 'Export Member',
    role: Role.MEMBER,
  });
  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe.runIf(databaseReady)(
  'GET /api/v1/leads/export/csv (PostgreSQL integration)',
  () => {
    const app = createApp();

    beforeAll(async () => {
      await prisma.lead.deleteMany({ where: { id: { in: EXPORT_LEAD_IDS } } });

      for (const lead of Object.values(EXPORT_LEADS)) {
        await prisma.lead.create({ data: lead });
      }

      await prisma.leadContact.create({
        data: {
          leadId: EXPORT_LEADS.high.id,
          type: ContactType.EMAIL,
          value: 'sales@formula-boutique.test',
          verificationStatus: VerificationStatus.VERIFIED,
          sourceUrl: EXPORT_LEADS.high.facebookUrl,
        },
      });
    });

    afterAll(async () => {
      await prisma.lead.deleteMany({ where: { id: { in: EXPORT_LEAD_IDS } } });
      await prisma.$disconnect();
    });

    it('filters by minScore=70 and sanitizes dangerous leading characters in CSV output', async () => {
      const res = await request(app)
        .get('/api/v1/leads/export/csv?minScore=70')
        .set('Cookie', memberCookie());

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('text/csv');

      const lines = res.text.trimEnd().split('\r\n');
      expect(lines[0]).toBe(CSV_EXPORT_HEADERS.join(','));
      expect(res.text).toContain(`"'=Formula Boutique"`);
      expect(res.text).toContain(`'+8801799000011`);
      expect(res.text).toContain('sales@formula-boutique.test');
      expect(res.text).not.toContain('Low Score Shop');
    });
  }
);
