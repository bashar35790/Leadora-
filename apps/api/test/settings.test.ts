import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { prisma } from '@dokanmela/db';
import { Role } from '@dokanmela/shared';
import { createApp } from '../src/server.js';
import {
  AUTH_COOKIE_NAME,
  signAuthToken,
} from '../src/services/auth.service.js';

const databaseReady = process.env.__TEST_DATABASE_READY === 'true';

const MEMBER_ID = 'e1111111-1111-4111-8111-111111111111';
const ADMIN_ID = 'e2222222-2222-4222-8222-222222222222';
const SPREADSHEET_ID = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';

function authCookie(role: Role = Role.MEMBER): string {
  const token = signAuthToken({
    id: role === Role.ADMIN ? ADMIN_ID : MEMBER_ID,
    email:
      role === Role.ADMIN
        ? 'settings.admin@dokanmela.local'
        : 'settings.member@dokanmela.local',
    name: role === Role.ADMIN ? 'Settings Admin' : 'Settings Member',
    role,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

describe.skipIf(!databaseReady)('Settings endpoints', () => {
  beforeAll(async () => {
    await prisma.appSetting.deleteMany();
  });

  afterAll(async () => {
    await prisma.appSetting.deleteMany();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const app = createApp();

    const statusRes = await request(app).get('/api/v1/settings/status');
    const appRes = await request(app).get('/api/v1/settings/app');

    expect(statusRes.status).toBe(401);
    expect(appRes.status).toBe(401);
  });

  it('returns default app settings when none are stored', async () => {
    const res = await request(createApp())
      .get('/api/v1/settings/app')
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      outreachLanguage: 'bn',
      sheetsConfig: { spreadsheetId: '', defaultSheetName: 'Leads' },
    });
  });

  it('rejects a sheets test when no spreadsheet is configured', async () => {
    const res = await request(createApp())
      .post('/api/v1/settings/sheets/test')
      .set('Cookie', authCookie())
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('forbids MEMBER from updating app settings', async () => {
    const res = await request(createApp())
      .put('/api/v1/settings/app')
      .set('Cookie', authCookie())
      .send({ outreachLanguage: 'en' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');

    const readRes = await request(createApp())
      .get('/api/v1/settings/app')
      .set('Cookie', authCookie());

    expect(readRes.body.data.outreachLanguage).toBe('bn');
  });

  it('rejects an invalid outreach language', async () => {
    const res = await request(createApp())
      .put('/api/v1/settings/app')
      .set('Cookie', authCookie(Role.ADMIN))
      .send({ outreachLanguage: 'es' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an empty update payload', async () => {
    const res = await request(createApp())
      .put('/api/v1/settings/app')
      .set('Cookie', authCookie(Role.ADMIN))
      .send({});

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NO_UPDATES');
  });

  it('allows ADMIN to update outreach language and sheets config', async () => {
    const res = await request(createApp())
      .put('/api/v1/settings/app')
      .set('Cookie', authCookie(Role.ADMIN))
      .send({
        outreachLanguage: 'en',
        sheetsSpreadsheetId: SPREADSHEET_ID,
        sheetsDefaultSheetName: 'Export',
      });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      outreachLanguage: 'en',
      sheetsConfig: {
        spreadsheetId: SPREADSHEET_ID,
        defaultSheetName: 'Export',
      },
    });

    const persisted = await prisma.appSetting.findUnique({
      where: { key: 'outreachLanguage' },
    });

    expect(persisted?.value).toBe('en');
    expect(persisted?.updatedById).toBe(ADMIN_ID);

    const readRes = await request(createApp())
      .get('/api/v1/settings/app')
      .set('Cookie', authCookie());

    expect(readRes.body.data).toEqual(res.body.data);
  });

  it('merges partial sheets config updates without clearing other fields', async () => {
    const app = createApp();
    const adminCookie = authCookie(Role.ADMIN);

    await request(app)
      .put('/api/v1/settings/app')
      .set('Cookie', adminCookie)
      .send({ sheetsSpreadsheetId: 'new-spreadsheet-id' });

    let readRes = await request(app)
      .get('/api/v1/settings/app')
      .set('Cookie', adminCookie);

    expect(readRes.body.data.sheetsConfig).toEqual({
      spreadsheetId: 'new-spreadsheet-id',
      defaultSheetName: 'Export',
    });

    await request(app)
      .put('/api/v1/settings/app')
      .set('Cookie', adminCookie)
      .send({ sheetsDefaultSheetName: 'Leads 2026' });

    readRes = await request(app)
      .get('/api/v1/settings/app')
      .set('Cookie', adminCookie);

    expect(readRes.body.data.sheetsConfig).toEqual({
      spreadsheetId: 'new-spreadsheet-id',
      defaultSheetName: 'Leads 2026',
    });
  });

  it('returns provider, database, and Redis status', async () => {
    const res = await request(createApp())
      .get('/api/v1/settings/status')
      .set('Cookie', authCookie());

    expect(res.status).toBe(200);
    expect(res.body.data.database.status).toBe('connected');
    expect(['connected', 'disconnected']).toContain(res.body.data.redis.status);
    expect(res.body.data.mockMode).toBe(true);

    for (const provider of [
      'gemini',
      'braveSearch',
      'googlePlaces',
      'googleSheets',
    ]) {
      expect(['mock', 'configured', 'not_configured']).toContain(
        res.body.data.providers[provider]
      );
    }

    expect(typeof res.body.data.timestamp).toBe('string');
  });

  it('tests the stored spreadsheet connection for MEMBER in mock mode', async () => {
    const res = await request(createApp())
      .post('/api/v1/settings/sheets/test')
      .set('Cookie', authCookie())
      .send({});

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      connected: true,
      mock: true,
      spreadsheetId: 'new-spreadsheet-id',
      sheetName: 'Leads 2026',
    });
  });

  it('tests an explicitly supplied spreadsheet connection', async () => {
    const res = await request(createApp())
      .post('/api/v1/settings/sheets/test')
      .set('Cookie', authCookie())
      .send({ spreadsheetId: 'another-spreadsheet-id', sheetName: 'Sheet1' });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      connected: true,
      mock: true,
      spreadsheetId: 'another-spreadsheet-id',
      sheetName: 'Sheet1',
    });
  });
});
