import type {
  ExportHistory,
  ExportLeadItem,
  PrismaClient,
} from '@dokanmela/db';
import { prisma as defaultPrisma } from '@dokanmela/db';
import {
  DEFAULT_SHEET_NAME,
  type ExportableLeadRecord,
  type ExportLeadsToSheetsResult,
  type SheetsExportService,
} from './sheets-export.service.js';

export type DuplicateExportScope = 'sheet' | 'spreadsheet' | 'global';

export interface ExportHistoryWithItems extends ExportHistory {
  exportedLeads: ExportLeadItem[];
}

export interface FilterDuplicateLeadsInput<
  TLead extends { id: string } = { id: string },
> {
  leads: readonly TLead[];
  spreadsheetId: string;
  sheetName?: string;
  skipDuplicates?: boolean;
  scope?: DuplicateExportScope;
  createdById?: string | null;
}

export interface FilterDuplicateLeadsResult<
  TLead extends { id: string } = { id: string },
> {
  leadsToExport: TLead[];
  skippedLeadIds: string[];
  previouslyExportedIds: string[];
}

export interface RecordExportInput {
  spreadsheetId: string;
  sheetName?: string;
  createdById: string;
  leadIds: readonly string[];
  now?: Date;
}

export interface CreatePendingExportInput {
  spreadsheetId: string;
  sheetName?: string;
  createdById: string;
  now?: Date;
}

export interface CompleteExportInput {
  exportId: string;
  leadIds: readonly string[];
  now?: Date;
}

export interface ExecuteTrackedSheetsExportInput {
  spreadsheetId: string;
  sheetName?: string;
  createdById: string;
  leads: readonly ExportableLeadRecord[];
  sheetsService: Pick<SheetsExportService, 'exportLeads'>;
  skipDuplicates?: boolean;
  scope?: DuplicateExportScope;
  exportId?: string;
  now?: Date;
}

export interface ExecuteTrackedSheetsExportResult {
  exportHistory: ExportHistoryWithItems | null;
  exportedLeadIds: string[];
  skippedLeadIds: string[];
  totalExported: number;
  sheetsResult: ExportLeadsToSheetsResult | null;
}

export class ExportHistoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportHistoryError';
  }
}

function requireNonEmpty(
  value: string | null | undefined,
  label: string
): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    throw new ExportHistoryError(`${label} is required for export history`);
  }
  return trimmed;
}

function normalizeSheetName(sheetName?: string | null): string {
  const trimmed = typeof sheetName === 'string' ? sheetName.trim() : '';
  return trimmed || DEFAULT_SHEET_NAME;
}

function dedupeStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const raw of values) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (!value || seen.has(value)) {
      continue;
    }
    seen.add(value);
    unique.push(value);
  }

  return unique;
}

function resolveTimestamp(value: Date | undefined): Date {
  if (value === undefined) {
    return new Date();
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new ExportHistoryError('Export timestamp must be a valid Date');
  }
  return value;
}

/**
 * Tracks Google Sheets export operations in `ExportHistory` / `ExportLeadItem`
 * and filters out previously exported leads to prevent duplicate spreadsheet rows.
 */
export class ExportHistoryService {
  constructor(private readonly client: PrismaClient = defaultPrisma) {}

  async getPreviouslyExportedLeadIds(input: {
    leadIds: readonly string[];
    spreadsheetId: string;
    sheetName?: string;
    scope?: DuplicateExportScope;
    createdById?: string | null;
  }): Promise<string[]> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);
    const scope = input.scope ?? 'sheet';
    const createdById = input.createdById?.trim() || undefined;
    const uniqueLeadIds = dedupeStrings(input.leadIds);

    if (uniqueLeadIds.length === 0) {
      return [];
    }

    const scopeWhere =
      scope === 'global'
        ? createdById
          ? { exportHistory: { createdById } }
          : {}
        : scope === 'spreadsheet'
          ? {
              exportHistory: {
                spreadsheetId,
                ...(createdById ? { createdById } : {}),
              },
            }
          : {
              exportHistory: {
                spreadsheetId,
                sheetName,
                ...(createdById ? { createdById } : {}),
              },
            };

    const items = await this.client.exportLeadItem.findMany({
      where: {
        leadId: { in: uniqueLeadIds },
        ...scopeWhere,
      },
      select: { leadId: true },
    });

    return dedupeStrings(items.map(item => item.leadId));
  }

  async filterDuplicates<TLead extends { id: string }>(
    input: FilterDuplicateLeadsInput<TLead>
  ): Promise<FilterDuplicateLeadsResult<TLead>> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);
    const skipDuplicates = input.skipDuplicates ?? true;

    const seenInBatch = new Set<string>();
    const uniqueBatchLeads: TLead[] = [];
    const skippedLeadIds: string[] = [];

    for (const lead of input.leads) {
      const leadId = lead.id?.trim();
      if (!leadId) {
        continue;
      }

      if (skipDuplicates && seenInBatch.has(leadId)) {
        skippedLeadIds.push(leadId);
        continue;
      }

      seenInBatch.add(leadId);
      uniqueBatchLeads.push(lead);
    }

    if (!skipDuplicates || uniqueBatchLeads.length === 0) {
      return {
        leadsToExport: uniqueBatchLeads,
        skippedLeadIds,
        previouslyExportedIds: [],
      };
    }

    const previouslyExportedIds = await this.getPreviouslyExportedLeadIds({
      leadIds: uniqueBatchLeads.map(lead => lead.id),
      spreadsheetId,
      sheetName,
      scope: input.scope,
      createdById: input.createdById,
    });
    const previouslyExportedSet = new Set(previouslyExportedIds);

    const leadsToExport: TLead[] = [];
    for (const lead of uniqueBatchLeads) {
      if (previouslyExportedSet.has(lead.id)) {
        skippedLeadIds.push(lead.id);
      } else {
        leadsToExport.push(lead);
      }
    }

    return {
      leadsToExport,
      skippedLeadIds,
      previouslyExportedIds,
    };
  }

  async createPendingExport(
    input: CreatePendingExportInput
  ): Promise<ExportHistory> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);
    const createdById = requireNonEmpty(input.createdById, 'User ID');
    const createdAt = resolveTimestamp(input.now);

    return this.client.exportHistory.create({
      data: {
        spreadsheetId,
        sheetName,
        totalExported: 0,
        createdById,
        createdAt,
      },
    });
  }

  async completeExport(
    input: CompleteExportInput
  ): Promise<ExportHistoryWithItems> {
    const exportId = requireNonEmpty(input.exportId, 'Export ID');
    const uniqueLeadIds = dedupeStrings(input.leadIds);
    const exportedAt = resolveTimestamp(input.now);

    return this.client.exportHistory.update({
      where: { id: exportId },
      data: {
        totalExported: uniqueLeadIds.length,
        ...(uniqueLeadIds.length > 0
          ? {
              exportedLeads: {
                createMany: {
                  data: uniqueLeadIds.map(leadId => ({
                    leadId,
                    exportedAt,
                  })),
                  skipDuplicates: true,
                },
              },
            }
          : {}),
      },
      include: { exportedLeads: true },
    });
  }

  async recordExport(
    input: RecordExportInput
  ): Promise<ExportHistoryWithItems> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);
    const createdById = requireNonEmpty(input.createdById, 'User ID');
    const uniqueLeadIds = dedupeStrings(input.leadIds);
    const exportedAt = resolveTimestamp(input.now);

    return this.client.exportHistory.create({
      data: {
        spreadsheetId,
        sheetName,
        totalExported: uniqueLeadIds.length,
        createdById,
        createdAt: exportedAt,
        ...(uniqueLeadIds.length > 0
          ? {
              exportedLeads: {
                create: uniqueLeadIds.map(leadId => ({
                  leadId,
                  exportedAt,
                })),
              },
            }
          : {}),
      },
      include: { exportedLeads: true },
    });
  }

  /**
   * Filters duplicate leads, appends remaining rows to Google Sheets, and
   * persists `ExportHistory` + `ExportLeadItem` entries.
   */
  async executeTrackedSheetsExport(
    input: ExecuteTrackedSheetsExportInput
  ): Promise<ExecuteTrackedSheetsExportResult> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);
    const createdById = requireNonEmpty(input.createdById, 'User ID');
    const now = resolveTimestamp(input.now);

    const filtered = await this.filterDuplicates({
      leads: input.leads,
      spreadsheetId,
      sheetName,
      skipDuplicates: input.skipDuplicates,
      scope: input.scope,
      createdById,
    });

    if (filtered.leadsToExport.length === 0) {
      const exportHistory = input.exportId
        ? await this.completeExport({
            exportId: input.exportId,
            leadIds: [],
            now,
          })
        : null;

      return {
        exportHistory,
        exportedLeadIds: [],
        skippedLeadIds: filtered.skippedLeadIds,
        totalExported: 0,
        sheetsResult: null,
      };
    }

    const sheetsResult = await input.sheetsService.exportLeads({
      spreadsheetId,
      sheetName,
      leads: filtered.leadsToExport,
    });

    const exportedLeadIds = filtered.leadsToExport.map(lead => lead.id);
    const exportHistory = input.exportId
      ? await this.completeExport({
          exportId: input.exportId,
          leadIds: exportedLeadIds,
          now,
        })
      : await this.recordExport({
          spreadsheetId,
          sheetName,
          createdById,
          leadIds: exportedLeadIds,
          now,
        });

    return {
      exportHistory,
      exportedLeadIds,
      skippedLeadIds: filtered.skippedLeadIds,
      totalExported: exportedLeadIds.length,
      sheetsResult,
    };
  }

  async listExportHistory(
    options: {
      spreadsheetId?: string;
      createdById?: string;
      take?: number;
    } = {}
  ): Promise<ExportHistoryWithItems[]> {
    const spreadsheetId = options.spreadsheetId?.trim();
    const createdById = options.createdById?.trim();
    const take = options.take ?? 50;

    return this.client.exportHistory.findMany({
      where:
        spreadsheetId || createdById
          ? {
              ...(spreadsheetId ? { spreadsheetId } : {}),
              ...(createdById ? { createdById } : {}),
            }
          : undefined,
      orderBy: { createdAt: 'desc' },
      take,
      include: { exportedLeads: true },
    });
  }
}
