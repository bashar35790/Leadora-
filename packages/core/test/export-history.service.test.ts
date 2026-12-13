import { describe, expect, it, vi } from 'vitest';
import {
  LeadStatus,
  WebsiteStatus,
  type ExportHistory,
  type ExportLeadItem,
  type PrismaClient,
} from '@dokanmela/db';
import {
  ExportHistoryError,
  ExportHistoryService,
} from '../src/services/export-history.service.js';
import {
  SheetsExportService,
  type ExportableLeadRecord,
} from '../src/services/sheets-export.service.js';

const NOW = new Date('2026-12-13T18:10:00.000Z');

function makeLead(
  id: string,
  businessName: string
): ExportableLeadRecord {
  return {
    id,
    businessName,
    category: 'Clothing & Boutique',
    location: 'Dhaka',
    facebookUrl: `https://facebook.com/${id}`,
    websiteUrl: null,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    normalizedPhone: '+8801711001122',
    totalScore: 85,
    status: LeadStatus.NEW,
    createdAt: NOW,
    contacts: [],
    sources: [],
  };
}

function createInMemoryExportPrisma() {
  let seq = 0;
  const histories: ExportHistory[] = [];
  const items: ExportLeadItem[] = [];

  const attachItems = (history: ExportHistory) => ({
    ...history,
    exportedLeads: items.filter(item => item.exportId === history.id),
  });

  const client = {
    exportHistory: {
      create: vi.fn(
        async ({
          data,
        }: {
          data: {
            spreadsheetId: string;
            sheetName: string;
            totalExported: number;
            createdById: string;
            createdAt?: Date;
            exportedLeads?: {
              create?: Array<{ leadId: string; exportedAt?: Date }>;
            };
          };
        }) => {
          const history: ExportHistory = {
            id: `exp-${++seq}`,
            spreadsheetId: data.spreadsheetId,
            sheetName: data.sheetName,
            totalExported: data.totalExported,
            createdById: data.createdById,
            createdAt: data.createdAt ?? NOW,
          };
          histories.push(history);

          for (const entry of data.exportedLeads?.create ?? []) {
            items.push({
              id: `item-${++seq}`,
              exportId: history.id,
              leadId: entry.leadId,
              exportedAt: entry.exportedAt ?? NOW,
            });
          }

          return attachItems(history);
        }
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: {
            totalExported: number;
            exportedLeads?: {
              createMany?: {
                data: Array<{ leadId: string; exportedAt?: Date }>;
                skipDuplicates?: boolean;
              };
            };
          };
        }) => {
          const history = histories.find(row => row.id === where.id);
          if (!history) {
            throw new Error(`ExportHistory not found: ${where.id}`);
          }
          history.totalExported = data.totalExported;

          for (const entry of data.exportedLeads?.createMany?.data ?? []) {
            const exists = items.some(
              item =>
                item.exportId === history.id && item.leadId === entry.leadId
            );
            if (!exists) {
              items.push({
                id: `item-${++seq}`,
                exportId: history.id,
                leadId: entry.leadId,
                exportedAt: entry.exportedAt ?? NOW,
              });
            }
          }

          return attachItems(history);
        }
      ),
      findMany: vi.fn(
        async ({
          where,
          take,
        }: {
          where?: { spreadsheetId?: string };
          take?: number;
        } = {}) => {
          let rows = [...histories];
          if (where?.spreadsheetId) {
            rows = rows.filter(
              row => row.spreadsheetId === where.spreadsheetId
            );
          }
          rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
          return rows.slice(0, take ?? 50).map(attachItems);
        }
      ),
    },
    exportLeadItem: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: {
            leadId?: { in?: string[] };
            exportHistory?: { spreadsheetId?: string; sheetName?: string };
          };
        }) => {
          return items
            .filter(item => {
              if (where.leadId?.in && !where.leadId.in.includes(item.leadId)) {
                return false;
              }
              if (where.exportHistory) {
                const parent = histories.find(h => h.id === item.exportId);
                if (!parent) return false;
                if (
                  where.exportHistory.spreadsheetId &&
                  parent.spreadsheetId !== where.exportHistory.spreadsheetId
                ) {
                  return false;
                }
                if (
                  where.exportHistory.sheetName &&
                  parent.sheetName !== where.exportHistory.sheetName
                ) {
                  return false;
                }
              }
              return true;
            })
            .map(item => ({ leadId: item.leadId }));
        }
      ),
    },
  };

  return {
    prisma: client as unknown as PrismaClient,
    histories,
    items,
  };
}

describe('ExportHistoryService', () => {
  it('filters duplicate leads across two exports on the same lead set', async () => {
    const db = createInMemoryExportPrisma();
    const historyService = new ExportHistoryService(db.prisma);
    const sheetsService = new SheetsExportService({
      env: { USE_MOCK_PROVIDERS: 'true' },
    });

    const lead1 = makeLead('lead-1', 'Aarong Boutique');
    const lead2 = makeLead('lead-2', 'Maya Cosmetics');
    const lead3 = makeLead('lead-3', 'Sharee Ghor');

    // Export 1: lead-1 and lead-2 (+ intra-batch duplicate lead-1)
    const firstExport = await historyService.executeTrackedSheetsExport({
      spreadsheetId: 'sheet-dhaka-1',
      sheetName: 'Leads',
      createdById: 'user-1',
      leads: [lead1, lead2, lead1],
      sheetsService,
      now: NOW,
    });

    expect(firstExport.exportedLeadIds).toEqual(['lead-1', 'lead-2']);
    expect(firstExport.skippedLeadIds).toEqual(['lead-1']);
    expect(firstExport.totalExported).toBe(2);
    expect(firstExport.exportHistory?.totalExported).toBe(2);
    expect(firstExport.exportHistory?.exportedLeads).toHaveLength(2);
    // 1 header row + 2 data rows
    expect(sheetsService.getMockSheetRows('sheet-dhaka-1', 'Leads')).toHaveLength(
      3
    );

    // Export 2: overlapping set [lead-1, lead-2, lead-3] -> only lead-3 exported
    const secondExport = await historyService.executeTrackedSheetsExport({
      spreadsheetId: 'sheet-dhaka-1',
      sheetName: 'Leads',
      createdById: 'user-1',
      leads: [lead1, lead2, lead3],
      sheetsService,
      now: new Date('2026-12-13T18:15:00.000Z'),
    });

    expect(secondExport.exportedLeadIds).toEqual(['lead-3']);
    expect(secondExport.skippedLeadIds).toEqual(['lead-1', 'lead-2']);
    expect(secondExport.totalExported).toBe(1);
    expect(sheetsService.getMockSheetRows('sheet-dhaka-1', 'Leads')).toHaveLength(
      4
    );

    // Export 3: same lead set with no new leads -> completely filtered out
    const thirdExport = await historyService.executeTrackedSheetsExport({
      spreadsheetId: 'sheet-dhaka-1',
      sheetName: 'Leads',
      createdById: 'user-1',
      leads: [lead1, lead2, lead3],
      sheetsService,
    });

    expect(thirdExport.exportedLeadIds).toEqual([]);
    expect(thirdExport.skippedLeadIds).toEqual(['lead-1', 'lead-2', 'lead-3']);
    expect(thirdExport.totalExported).toBe(0);
    expect(thirdExport.sheetsResult).toBeNull();
    expect(db.histories).toHaveLength(2);
  });

  it('scopes duplicate detection by sheet/spreadsheet and supports skipDuplicates: false', async () => {
    const db = createInMemoryExportPrisma();
    const historyService = new ExportHistoryService(db.prisma);

    await historyService.recordExport({
      spreadsheetId: 'sheet-a',
      sheetName: 'Dhaka',
      createdById: 'user-1',
      leadIds: ['lead-1'],
      now: NOW,
    });

    const lead1 = { id: 'lead-1' };
    const lead2 = { id: 'lead-2' };

    // Same spreadsheet & sheet -> filtered
    const sameSheet = await historyService.filterDuplicates({
      leads: [lead1, lead2],
      spreadsheetId: 'sheet-a',
      sheetName: 'Dhaka',
    });
    expect(sameSheet.leadsToExport).toEqual([lead2]);
    expect(sameSheet.skippedLeadIds).toEqual(['lead-1']);

    // Different sheet tab under default 'sheet' scope -> allowed
    const otherTab = await historyService.filterDuplicates({
      leads: [lead1, lead2],
      spreadsheetId: 'sheet-a',
      sheetName: 'Chattogram',
    });
    expect(otherTab.leadsToExport).toEqual([lead1, lead2]);

    // 'spreadsheet' scope across tabs -> filtered
    const sameSpreadsheetScope = await historyService.filterDuplicates({
      leads: [lead1, lead2],
      spreadsheetId: 'sheet-a',
      sheetName: 'Chattogram',
      scope: 'spreadsheet',
    });
    expect(sameSpreadsheetScope.leadsToExport).toEqual([lead2]);

    // 'global' scope across spreadsheets -> filtered
    const globalScope = await historyService.filterDuplicates({
      leads: [lead1, lead2],
      spreadsheetId: 'sheet-b',
      sheetName: 'Leads',
      scope: 'global',
    });
    expect(globalScope.leadsToExport).toEqual([lead2]);

    // skipDuplicates: false -> allows re-exporting lead-1
    const allowDuplicate = await historyService.filterDuplicates({
      leads: [lead1, lead2],
      spreadsheetId: 'sheet-a',
      sheetName: 'Dhaka',
      skipDuplicates: false,
    });
    expect(allowDuplicate.leadsToExport).toEqual([lead1, lead2]);
    expect(allowDuplicate.skippedLeadIds).toEqual([]);
  });

  it('supports pending export creation + completion for queued background exports and history listing', async () => {
    const db = createInMemoryExportPrisma();
    const historyService = new ExportHistoryService(db.prisma);
    const sheetsService = new SheetsExportService({
      env: { USE_MOCK_PROVIDERS: 'true' },
    });

    const pending = await historyService.createPendingExport({
      spreadsheetId: 'sheet-queued',
      sheetName: 'Leads',
      createdById: 'user-1',
      now: NOW,
    });
    expect(pending.totalExported).toBe(0);

    const completed = await historyService.executeTrackedSheetsExport({
      exportId: pending.id,
      spreadsheetId: 'sheet-queued',
      sheetName: 'Leads',
      createdById: 'user-1',
      leads: [makeLead('lead-10', 'Nokshi Kotha')],
      sheetsService,
      now: new Date('2026-12-13T18:20:00.000Z'),
    });

    expect(completed.exportHistory?.id).toBe(pending.id);
    expect(completed.exportHistory?.totalExported).toBe(1);
    expect(completed.exportHistory?.exportedLeads).toHaveLength(1);

    const list = await historyService.listExportHistory({
      spreadsheetId: 'sheet-queued',
    });
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(pending.id);
  });

  it('throws ExportHistoryError for missing required identifiers', async () => {
    const db = createInMemoryExportPrisma();
    const service = new ExportHistoryService(db.prisma);

    await expect(
      service.recordExport({
        spreadsheetId: '  ',
        createdById: 'user-1',
        leadIds: ['lead-1'],
      })
    ).rejects.toThrow(ExportHistoryError);

    await expect(
      service.createPendingExport({
        spreadsheetId: 'sheet-1',
        createdById: '',
      })
    ).rejects.toThrow(ExportHistoryError);

    await expect(
      service.completeExport({
        exportId: '',
        leadIds: ['lead-1'],
      })
    ).rejects.toThrow(ExportHistoryError);
  });
});
