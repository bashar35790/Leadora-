import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { authUserLookupMock } from '../test/mock-auth.js';
import {
  ContactType,
  LeadStatus,
  QualificationStatus,
  Role,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/shared';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
}));

vi.mock('@dokanmela/db', async importOriginal => {
  const actual = await importOriginal<typeof import('@dokanmela/db')>();
  return {
    ...actual,
    prisma: {
      user: {
        findUnique: authUserLookupMock(),
      },
      lead: {
        findMany: mocks.findMany,
      },
    },
  };
});

import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';
import {
  CSV_EXPORT_HEADERS,
  CSV_STREAM_BATCH_SIZE,
  formatCsvRow,
  sanitizeCsvCell,
  type CsvExportLeadRecord,
} from './csv-export.controller.js';

const NOW = new Date('2026-12-13T12:00:00.000Z');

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

function makeLeadRecord(
  overrides: Partial<CsvExportLeadRecord> = {}
): CsvExportLeadRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    createdById: 'member-1',
    businessName: 'Rongdhonu Boutique',
    normalizedName: 'rongdhonu boutique',
    category: 'Clothing & Boutique',
    location: 'Dhanmondi, Dhaka',
    address: 'House 12, Road 27',
    city: 'Dhaka',
    status: LeadStatus.NEW,
    firstDiscoveredByJobId: null,
    latitude: null,
    longitude: null,
    osmId: null,
    facebookUrl: 'https://facebook.com/rongdhonu',
    facebookPageId: null,
    hasActiveFacebook: true,
    websiteUrl: null,
    normalizedDomain: null,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    websiteCheckedAt: NOW,
    qualificationStatus: QualificationStatus.PENDING,
    normalizedPhone: '+8801711001122',
    totalScore: 85,
    createdAt: NOW,
    updatedAt: NOW,
    contacts: [
      {
        id: 'c-phone',
        leadId: '11111111-1111-4111-8111-111111111111',
        type: ContactType.PHONE,
        value: '+8801711001122',
        verificationStatus: VerificationStatus.VERIFIED,
        sourceUrl: 'https://facebook.com/rongdhonu',
        extractedAt: NOW,
      },
      {
        id: 'c-email',
        leadId: '11111111-1111-4111-8111-111111111111',
        type: ContactType.EMAIL,
        value: 'hello@rongdhonu.test',
        verificationStatus: VerificationStatus.UNVERIFIED,
        sourceUrl: 'https://facebook.com/rongdhonu',
        extractedAt: NOW,
      },
      {
        id: 'c-wa',
        leadId: '11111111-1111-4111-8111-111111111111',
        type: ContactType.WHATSAPP,
        value: '+8801711001199',
        verificationStatus: VerificationStatus.VERIFIED,
        sourceUrl: 'https://facebook.com/rongdhonu',
        extractedAt: NOW,
      },
    ],
    sources: [
      {
        id: 's-1',
        leadId: '11111111-1111-4111-8111-111111111111',
        provider: 'FACEBOOK_DISCOVERY',
        externalId: 'fb-1',
        sourceUrl: 'https://facebook.com/rongdhonu',
        metadata: null,
        collectedAt: NOW,
        refreshAfter: null,
      },
    ],
    ...overrides,
  };
}

describe('CSV sanitization utilities', () => {
  it('prefixes formula injection triggers (=, +, -, @, tab, CR) with a single quote', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(sanitizeCsvCell('+8801711001122')).toBe(`'+8801711001122`);
    expect(sanitizeCsvCell('-2+3')).toBe(`'-2+3`);
    expect(sanitizeCsvCell('@SUM(A1:A5)')).toBe(`'@SUM(A1:A5)`);
    expect(sanitizeCsvCell('\t=1+1')).toBe(`'\t=1+1`);
    expect(sanitizeCsvCell('\r=1+1')).toBe(`"'\r=1+1"`);
  });

  it('handles nulls, dates, commas, quotes, and leading/trailing whitespace per RFC 4180', () => {
    expect(sanitizeCsvCell(null)).toBe('');
    expect(sanitizeCsvCell(undefined)).toBe('');
    expect(sanitizeCsvCell(NOW)).toBe('2026-12-13T12:00:00.000Z');
    expect(sanitizeCsvCell('Dhaka, Bangladesh')).toBe('"Dhaka, Bangladesh"');
    expect(sanitizeCsvCell('Say "Hi"')).toBe('"Say ""Hi"""');
    expect(sanitizeCsvCell(' padded ')).toBe('" padded "');
    expect(formatCsvRow(['A', '=B1', 'C, D'])).toBe(`A,'=B1,"C, D"`);
  });
});

describe('GET /api/v1/leads/export/csv', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findMany.mockResolvedValue([]);
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(createApp()).get('/api/v1/leads/export/csv');

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it('validates query parameters before opening the CSV stream', async () => {
    const res = await request(createApp())
      .get('/api/v1/leads/export/csv?minScore=150')
      .set('Cookie', authCookie(Role.MEMBER));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it('streams sanitized CSV attachment filtered by minScore=70', async () => {
    const maliciousLead = makeLeadRecord({
      businessName: '=HYPERLINK("http://evil.test","Click")',
      category: '@Clothing',
      location: '-Dhanmondi, Dhaka',
      normalizedPhone: '+8801711001122',
      totalScore: 92,
      contacts: [
        {
          id: 'c-invalid',
          leadId: '11111111-1111-4111-8111-111111111111',
          type: ContactType.EMAIL,
          value: 'bad@invalid.test',
          verificationStatus: VerificationStatus.INVALID,
          sourceUrl: 'https://facebook.com/rongdhonu',
          extractedAt: NOW,
        },
        {
          id: 'c-valid-email',
          leadId: '11111111-1111-4111-8111-111111111111',
          type: ContactType.EMAIL,
          value: '@admin@rongdhonu.test',
          verificationStatus: VerificationStatus.VERIFIED,
          sourceUrl: 'https://facebook.com/rongdhonu',
          extractedAt: NOW,
        },
      ],
    });
    mocks.findMany.mockResolvedValueOnce([maliciousLead]);

    const res = await request(createApp())
      .get('/api/v1/leads/export/csv?minScore=70&includeUnknown=false')
      .set('Cookie', authCookie(Role.MEMBER));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="dokanmela-leads-\d{4}-\d{2}-\d{2}\.csv"$/
    );

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [{ createdById: 'member-1' }, { totalScore: { gte: 70 } }],
        },
        take: CSV_STREAM_BATCH_SIZE,
      })
    );

    const lines = res.text.trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(CSV_EXPORT_HEADERS.join(','));
    expect(lines[1]).toContain(`"'=HYPERLINK(""http://evil.test"",""Click"")"`);
    expect(lines[1]).toContain(`'@Clothing`);
    expect(lines[1]).toContain(`"'-Dhanmondi, Dhaka"`);
    expect(lines[1]).toContain(`'+8801711001122`);
    expect(lines[1]).toContain(`'@admin@rongdhonu.test`);
    expect(lines[1]).not.toContain('bad@invalid.test');
    expect(lines[1]).toContain(
      ',92,NEW,https://facebook.com/rongdhonu,VERIFIED,'
    );
  });

  it('streams multiple cursor batches when results exceed batch size', async () => {
    const firstBatch = Array.from(
      { length: CSV_STREAM_BATCH_SIZE },
      (_, index) =>
        makeLeadRecord({
          id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
          businessName: `Shop ${index + 1}`,
          contacts: [],
          sources: [],
        })
    );
    const secondBatch = [
      makeLeadRecord({
        id: '00000000-0000-4000-8000-000000000201',
        businessName: 'Shop 201',
        contacts: [],
        sources: [],
      }),
    ];

    mocks.findMany
      .mockResolvedValueOnce(firstBatch)
      .mockResolvedValueOnce(secondBatch);

    const res = await request(createApp())
      .get('/api/v1/leads/export/csv')
      .set('Cookie', authCookie(Role.ADMIN));

    expect(res.status).toBe(200);
    expect(mocks.findMany).toHaveBeenCalledTimes(2);
    expect(mocks.findMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cursor: { id: firstBatch[firstBatch.length - 1].id },
        skip: 1,
      })
    );

    const lines = res.text.trimEnd().split('\r\n');
    expect(lines).toHaveLength(CSV_STREAM_BATCH_SIZE + 2);
    expect(lines[lines.length - 1]).toContain('Shop 201');
  });

  it('returns headers row only when no leads match the filter', async () => {
    mocks.findMany.mockResolvedValueOnce([]);

    const res = await request(createApp())
      .get('/api/v1/leads/export/csv?minScore=99')
      .set('Cookie', authCookie(Role.MEMBER));

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text).toBe(`${CSV_EXPORT_HEADERS.join(',')}\r\n`);
  });
});
