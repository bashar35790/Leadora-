import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import {
  ContactType,
  LeadStatus,
  Role,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/shared';

const mocks = vi.hoisted(() => ({
  qualifyLead: vi.fn(),
  scoreLead: vi.fn(),
  findLead: vi.fn(),
  findAppSetting: vi.fn(),
  findUser: vi.fn(),
  createActivityLog: vi.fn(),
}));

vi.mock('@dokanmela/db', () => ({
  prisma: {
    lead: {
      findUnique: mocks.findLead,
    },
    appSetting: {
      findUnique: mocks.findAppSetting,
    },
    user: {
      findUnique: mocks.findUser,
    },
    activityLog: {
      create: mocks.createActivityLog,
    },
  },
}));

vi.mock('@dokanmela/core', async () => {
  const actual =
    await vi.importActual<typeof import('@dokanmela/core')>('@dokanmela/core');

  return {
    ...actual,
    AiLeadQualificationService: class {
      qualifyLead = mocks.qualifyLead;
    },
    ScoringService: class {
      scoreLead = mocks.scoreLead;
    },
  };
});

import { AiQualificationValidationError } from '@dokanmela/core';
import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';

const LEAD_ID = 'c1111111-1111-4111-8111-111111111111';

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

function makeLeadRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: LEAD_ID,
    businessName: 'Rongdhonu Boutique',
    normalizedName: 'rongdhonu boutique',
    category: 'Clothing',
    city: 'Dhaka',
    location: 'Dhanmondi, Dhaka',
    status: LeadStatus.NEW,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    websiteUrl: null,
    facebookUrl: 'https://facebook.com/rongdhonu',
    hasActiveFacebook: true,
    normalizedPhone: '+8801799000111',
    totalScore: 0,
    contacts: [
      {
        id: 'cnt-1',
        leadId: LEAD_ID,
        type: ContactType.PHONE,
        value: '+8801799000111',
        verificationStatus: VerificationStatus.VERIFIED,
        sourceUrl: 'https://facebook.com/rongdhonu',
        extractedAt: new Date('2026-12-01T10:00:00Z'),
      },
      {
        id: 'cnt-2',
        leadId: LEAD_ID,
        type: ContactType.EMAIL,
        value: 'invalid@example.com',
        verificationStatus: VerificationStatus.INVALID,
        sourceUrl: 'https://facebook.com/rongdhonu',
        extractedAt: new Date('2026-12-01T10:00:00Z'),
      },
    ],
    sources: [
      {
        id: 'src-1',
        leadId: LEAD_ID,
        provider: 'META_GRAPH',
        externalId: 'page-1',
        sourceUrl: 'https://facebook.com/rongdhonu',
        metadata: {
          about: 'Boutique store selling sharee and panjabi',
        },
        collectedAt: new Date('2026-12-01T10:00:00Z'),
      },
    ],
    aiQualification: null,
    ...overrides,
  };
}

describe('POST /api/v1/leads/:id/qualify', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findAppSetting.mockResolvedValue({ value: 'en' });
    mocks.findUser.mockResolvedValue({ id: 'member-1' });
    mocks.createActivityLog.mockResolvedValue({ id: 'act-1' });
  });

  it('rejects unauthenticated callers with 401', async () => {
    const res = await request(createApp()).post(
      `/api/v1/leads/${LEAD_ID}/qualify`
    );

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 404 when the lead does not exist', async () => {
    mocks.findLead.mockResolvedValue(null);

    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('LEAD_NOT_FOUND');
  });

  it('uses AppSetting outreachLanguage, excludes INVALID contacts from scoring, and records activity', async () => {
    const baseLead = makeLeadRecord();
    const qualification = {
      id: 'qual-1',
      leadId: LEAD_ID,
      businessSummary: 'Rongdhonu Boutique sells traditional apparel.',
      identifiedProducts: ['Sharee', 'Panjabi'],
      hasProductShowcase: true,
      productEvidenceSnippet: 'Boutique store selling sharee and panjabi',
      productEvidenceUrl: 'https://facebook.com/rongdhonu',
      hasOnlineOrdering: false,
      orderingEvidenceSnippet: null,
      orderingEvidenceUrl: null,
      dokanMelaFitPitch: 'Launch an online catalog storefront.',
      recommendedOutreach: 'Hello Rongdhonu Boutique!',
      outreachLanguage: 'en',
      evidenceHash: 'a'.repeat(64),
      qualifiedAt: new Date('2026-12-13T07:00:00Z'),
    };
    const scoreBreakdown = {
      id: 'score-1',
      leadId: LEAD_ID,
      activeFacebookScore: 20,
      noWebsiteScore: 30,
      phoneAvailableScore: 15,
      emailAvailableScore: 0,
      productActivityScore: 10,
      onlineOrderingScore: 0,
      totalScore: 75,
      calculatedAt: new Date('2026-12-13T07:00:00Z'),
    };

    mocks.findLead.mockResolvedValueOnce(baseLead).mockResolvedValueOnce({
      ...baseLead,
      totalScore: 75,
      aiQualification: qualification,
      scoreBreakdown,
    });

    mocks.qualifyLead.mockResolvedValue({
      qualification,
      skipped: false,
      evidenceHash: 'a'.repeat(64),
    });
    mocks.scoreLead.mockResolvedValue(scoreBreakdown);

    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie(Role.MEMBER));

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.skipped).toBe(false);
    expect(res.body.data.scoreBreakdown.totalScore).toBe(75);
    expect(mocks.qualifyLead).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: LEAD_ID,
        outreachLanguage: 'en',
      })
    );
    expect(mocks.scoreLead).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: LEAD_ID,
        hasPublicPhone: true,
        hasPublicEmail: false,
      })
    );
    expect(mocks.createActivityLog).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 'member-1',
          action: 'LEAD_QUALIFIED',
          entityType: 'LEAD',
          entityId: LEAD_ID,
        }),
      })
    );
  });

  it('skips creating a duplicate activity log when evidence hash is unchanged', async () => {
    const baseLead = makeLeadRecord({
      aiQualification: {
        outreachLanguage: 'bn',
      },
    });
    mocks.findLead.mockResolvedValue(baseLead);
    mocks.qualifyLead.mockResolvedValue({
      qualification: {
        hasProductShowcase: false,
        productEvidenceSnippet: null,
        hasOnlineOrdering: false,
        orderingEvidenceSnippet: null,
      },
      skipped: true,
      evidenceHash: 'b'.repeat(64),
    });
    mocks.scoreLead.mockResolvedValue({ totalScore: 65 });

    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie(Role.ADMIN));

    expect(res.status).toBe(200);
    expect(res.body.data.skipped).toBe(true);
    expect(mocks.createActivityLog).not.toHaveBeenCalled();
  });

  it('maps AiQualificationValidationError to 422 AI_QUALIFICATION_INVALID', async () => {
    mocks.findLead.mockResolvedValue(makeLeadRecord());
    mocks.qualifyLead.mockRejectedValue(
      new AiQualificationValidationError('Invalid schema', ['missing field'])
    );

    const res = await request(createApp())
      .post(`/api/v1/leads/${LEAD_ID}/qualify`)
      .set('Cookie', authCookie());

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('AI_QUALIFICATION_INVALID');
  });
});
