import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { authUserLookupMock } from '../test/mock-auth.js';
import { Role } from '@dokanmela/shared';

const mocks = vi.hoisted(() => ({
  findLeads: vi.fn(),
  findSetting: vi.fn(),
  createExport: vi.fn(),
  deleteExport: vi.fn(),
  enqueueExportJob: vi.fn(),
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
        findMany: mocks.findLeads,
      },
      appSetting: {
        findUnique: mocks.findSetting,
      },
      exportHistory: {
        create: mocks.createExport,
        delete: mocks.deleteExport,
      },
    },
  };
});

vi.mock('../queues/index.js', () => ({
  enqueueExportJob: mocks.enqueueExportJob,
}));

import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';
import { MAX_FILTERED_EXPORT_LEADS } from './sheets-export.controller.js';

const LEAD_ID_1 = 'c1111111-1111-4111-8111-111111111111';
const LEAD_ID_2 = 'c2222222-2222-4222-8222-222222222222';
const EXPORT_ID = 'e1111111-1111-4111-8111-111111111111';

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

describe('POST /api/v1/leads/export/sheets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findSetting.mockResolvedValue({
      key: 'sheetsConfig',
      value: { spreadsheetId: 'stored-sheet-id', defaultSheetName: 'Exports' },
      updatedById: null,
      updatedAt: new Date('2026-12-13T12:00:00.000Z'),
    });
    mocks.findLeads.mockResolvedValue([{ id: LEAD_ID_1 }]);
    mocks.createExport.mockResolvedValue({
      id: EXPORT_ID,
      spreadsheetId: 'stored-sheet-id',
      sheetName: 'Exports',
      totalExported: 0,
      createdById: 'member-1',
      createdAt: new Date('2026-12-13T12:00:00.000Z'),
    });
    mocks.enqueueExportJob.mockResolvedValue({
      jobId: `export-${EXPORT_ID}`,
      deterministicJobId: `export:${EXPORT_ID}`,
      status: 'QUEUED',
    });
  });

  it('rejects unauthenticated callers with 401', async () => {
    const res = await request(createApp())
      .post('/api/v1/leads/export/sheets')
      .send({ leadIds: [LEAD_ID_1] });

    expect(res.status).toBe(401);
    expect(mocks.enqueueExportJob).not.toHaveBeenCalled();
  });

  it('enqueues an export using the stored spreadsheet and sheet name', async () => {
    const res = await request(createApp())
      .post('/api/v1/leads/export/sheets')
      .set('Cookie', authCookie())
      .send({ leadIds: [LEAD_ID_1] });

    expect(res.status).toBe(202);
    expect(res.body.data).toMatchObject({
      exportHistoryId: EXPORT_ID,
      spreadsheetId: 'stored-sheet-id',
      sheetName: 'Exports',
      totalLeads: 1,
      jobId: `export-${EXPORT_ID}`,
      status: 'QUEUED',
    });

    expect(mocks.createExport).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          spreadsheetId: 'stored-sheet-id',
          sheetName: 'Exports',
          totalExported: 0,
          createdById: 'member-1',
        }),
      })
    );
    expect(mocks.enqueueExportJob).toHaveBeenCalledWith({
      exportHistoryId: EXPORT_ID,
      spreadsheetId: 'stored-sheet-id',
      sheetName: 'Exports',
      leadIds: [LEAD_ID_1],
      requestedBy: 'member-1',
      skipDuplicates: true,
    });
  });

  it('prefers request overrides over stored Sheets settings', async () => {
    const res = await request(createApp())
      .post('/api/v1/leads/export/sheets')
      .set('Cookie', authCookie(Role.ADMIN))
      .send({
        leadIds: [LEAD_ID_1],
        spreadsheetId: 'request-sheet-id',
        sheetName: 'Requested Tab',
        skipDuplicates: false,
      });

    expect(res.status).toBe(202);
    expect(mocks.enqueueExportJob).toHaveBeenCalledWith(
      expect.objectContaining({
        spreadsheetId: 'request-sheet-id',
        sheetName: 'Requested Tab',
        requestedBy: 'admin-1',
        skipDuplicates: false,
      })
    );
  });

  it('resolves leads from filter criteria when no IDs are provided', async () => {
    mocks.findLeads.mockResolvedValue([{ id: LEAD_ID_1 }, { id: LEAD_ID_2 }]);

    const res = await request(createApp())
      .post('/api/v1/leads/export/sheets')
      .set('Cookie', authCookie())
      .send({ category: 'Clothing', minScore: 70 });

    expect(res.status).toBe(202);
    expect(res.body.data.totalLeads).toBe(2);
    expect(mocks.findLeads).toHaveBeenCalledWith(
      expect.objectContaining({
        take: MAX_FILTERED_EXPORT_LEADS,
        where: expect.objectContaining({ AND: expect.any(Array) }),
      })
    );
  });

  it('rejects an export when no leads match', async () => {
    mocks.findLeads.mockResolvedValue([]);

    const res = await request(createApp())
      .post('/api/v1/leads/export/sheets')
      .set('Cookie', authCookie())
      .send({ leadIds: [LEAD_ID_1] });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NO_MATCHING_LEADS');
    expect(mocks.createExport).not.toHaveBeenCalled();
  });

  it('drops the pending history row and returns 503 when the queue is down', async () => {
    mocks.enqueueExportJob.mockRejectedValue(
      new Error('connect ECONNREFUSED 127.0.0.1:6379')
    );
    mocks.deleteExport.mockResolvedValue({ id: EXPORT_ID });

    const res = await request(createApp())
      .post('/api/v1/leads/export/sheets')
      .set('Cookie', authCookie())
      .send({ leadIds: [LEAD_ID_1] });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('QUEUE_UNAVAILABLE');
    expect(mocks.deleteExport).toHaveBeenCalledWith({
      where: { id: EXPORT_ID },
    });
  });

  it('rejects malformed lead IDs with 400', async () => {
    const res = await request(createApp())
      .post('/api/v1/leads/export/sheets')
      .set('Cookie', authCookie())
      .send({ leadIds: ['not-a-uuid'] });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(mocks.enqueueExportJob).not.toHaveBeenCalled();
  });
});
