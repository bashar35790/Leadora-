import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import type { ExportHistoryService } from '@dokanmela/core';
import { ExportProcessor } from '../src/processors/export.processor.js';

const EXPORT_ID = 'e1111111-1111-4111-8111-111111111111';
const LEAD_ID_1 = 'c1111111-1111-4111-8111-111111111111';
const LEAD_ID_2 = 'c2222222-2222-4222-8222-222222222222';

function makeLead(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    businessName: `Business ${id}`,
    normalizedName: `business ${id}`,
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    city: 'Dhaka',
    facebookUrl: `https://facebook.com/${id}`,
    websiteUrl: null,
    websiteStatus: 'NO_WEBSITE_FOUND',
    normalizedPhone: '+8801711001122',
    totalScore: 85,
    status: 'NEW',
    createdAt: new Date('2026-12-13T12:00:00.000Z'),
    contacts: [],
    sources: [],
    ...overrides,
  };
}

function createMockClient(options: { history?: unknown } = {}) {
  return {
    exportHistory: {
      findUnique: vi.fn(async () =>
        options.history === undefined
          ? {
              id: EXPORT_ID,
              spreadsheetId: 'stored-sheet-id',
              sheetName: 'Leads',
              totalExported: 0,
              createdById: 'member-1',
            }
          : options.history
      ),
    },
    lead: {
      findMany: vi.fn(async () => [makeLead(LEAD_ID_1), makeLead(LEAD_ID_2)]),
    },
    user: {
      findUnique: vi.fn(async () => ({ id: 'member-1' })),
    },
    activityLog: {
      create: vi.fn(async () => ({ id: 'activity-1' })),
    },
  } as unknown as PrismaClient;
}

function createExportHistoryServiceStub(
  outcome: Awaited<
    ReturnType<ExportHistoryService['executeTrackedSheetsExport']>
  >
) {
  return {
    executeTrackedSheetsExport: vi.fn(async () => outcome),
  } as unknown as ExportHistoryService;
}

describe('ExportProcessor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads ordered unique leads, appends rows, and records an audit entry', async () => {
    const client = createMockClient();
    const exportHistoryService = createExportHistoryServiceStub({
      exportHistory: null,
      exportedLeadIds: [LEAD_ID_2, LEAD_ID_1],
      skippedLeadIds: [],
      totalExported: 2,
      sheetsResult: {
        provider: 'MOCK_GOOGLE_SHEETS',
        spreadsheetId: 'stored-sheet-id',
        sheetName: 'Leads',
        updatedRows: 2,
        updatedRange: "'Leads'!A2:N3",
        mock: true,
        headersInitialized: true,
        sheetCreated: false,
        leadCount: 2,
      },
    });
    const progress: number[] = [];

    const processor = new ExportProcessor({
      client,
      exportHistoryService,
      sheetsService: {} as never,
    });

    const result = await processor.process(
      {
        exportHistoryId: EXPORT_ID,
        leadIds: [LEAD_ID_2, LEAD_ID_1, LEAD_ID_2],
        requestedBy: 'member-1',
      },
      {
        now: new Date('2026-12-13T12:00:00.000Z'),
        reportProgress: value => {
          progress.push(value);
        },
      }
    );

    expect(progress).toEqual([25, 80, 100]);
    expect(result).toMatchObject({
      exportHistoryId: EXPORT_ID,
      spreadsheetId: 'stored-sheet-id',
      sheetName: 'Leads',
      totalExported: 2,
      exportedLeadIds: [LEAD_ID_2, LEAD_ID_1],
      skippedLeadIds: [],
      updatedRange: "'Leads'!A2:N3",
      mock: true,
    });

    expect(client.lead.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: { in: [LEAD_ID_2, LEAD_ID_1] },
          createdById: 'member-1',
        },
      })
    );

    expect(
      exportHistoryService.executeTrackedSheetsExport
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        exportId: EXPORT_ID,
        spreadsheetId: 'stored-sheet-id',
        sheetName: 'Leads',
        createdById: 'member-1',
        skipDuplicates: true,
        leads: [
          expect.objectContaining({ id: LEAD_ID_2 }),
          expect.objectContaining({ id: LEAD_ID_1 }),
        ],
      })
    );

    expect(client.activityLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'member-1',
        action: 'LEADS_EXPORTED',
        entityType: 'EXPORT',
        entityId: EXPORT_ID,
        metadata: expect.objectContaining({
          spreadsheetId: 'stored-sheet-id',
          sheetName: 'Leads',
          totalExported: 2,
          skippedCount: 0,
        }),
      }),
    });
  });

  it('throws when the export history record is missing', async () => {
    const processor = new ExportProcessor({
      client: createMockClient({ history: null }),
      exportHistoryService: createExportHistoryServiceStub({
        exportHistory: null,
        exportedLeadIds: [],
        skippedLeadIds: [],
        totalExported: 0,
        sheetsResult: null,
      }),
      sheetsService: {} as never,
    });

    await expect(
      processor.process({ exportHistoryId: EXPORT_ID, leadIds: [LEAD_ID_1] })
    ).rejects.toThrow(/ExportHistory not found/i);
  });

  it('skips the audit entry when every lead was already exported', async () => {
    const client = createMockClient();
    const exportHistoryService = createExportHistoryServiceStub({
      exportHistory: null,
      exportedLeadIds: [],
      skippedLeadIds: [LEAD_ID_1, LEAD_ID_2],
      totalExported: 0,
      sheetsResult: null,
    });

    const processor = new ExportProcessor({
      client,
      exportHistoryService,
      sheetsService: {} as never,
    });

    const result = await processor.process({
      exportHistoryId: EXPORT_ID,
      leadIds: [LEAD_ID_1, LEAD_ID_2],
    });

    expect(result.totalExported).toBe(0);
    expect(result.skippedLeadIds).toEqual([LEAD_ID_1, LEAD_ID_2]);
    expect(client.activityLog.create).not.toHaveBeenCalled();
  });

  it('requires an export history ID', async () => {
    const processor = new ExportProcessor({
      client: createMockClient(),
      exportHistoryService: createExportHistoryServiceStub({
        exportHistory: null,
        exportedLeadIds: [],
        skippedLeadIds: [],
        totalExported: 0,
        sheetsResult: null,
      }),
      sheetsService: {} as never,
    });

    await expect(
      processor.process({ exportHistoryId: '  ', leadIds: [LEAD_ID_1] })
    ).rejects.toThrow(/exportHistoryId is required/i);
  });
});
