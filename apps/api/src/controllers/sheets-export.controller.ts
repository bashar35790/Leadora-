import { Request, Response, NextFunction } from 'express';
import { prisma } from '@dokanmela/db';
import { ExportHistoryService } from '@dokanmela/core';
import { sheetsExportRequestSchema } from '@dokanmela/shared';
import { env } from '../config/env.js';
import { setAuditContext } from '../middleware/audit-logger.js';
import { AppError } from '../middleware/errorHandler.js';
import { enqueueExportJob } from '../queues/index.js';
import { buildLeadWhere } from '../utils/lead-query.js';

const SHEETS_CONFIG_KEY = 'sheetsConfig';
const DEFAULT_SHEET_NAME = 'Leads';

/**
 * Safety cap for criteria-based exports: a single job should never stream an
 * unbounded number of rows into a customer spreadsheet.
 */
export const MAX_FILTERED_EXPORT_LEADS = 1000;

interface StoredSheetsConfig {
  spreadsheetId: string;
  defaultSheetName: string;
}

function normalizeStoredSheetsConfig(value: unknown): StoredSheetsConfig {
  const raw =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};

  return {
    spreadsheetId:
      typeof raw.spreadsheetId === 'string' ? raw.spreadsheetId.trim() : '',
    defaultSheetName:
      typeof raw.defaultSheetName === 'string' &&
      raw.defaultSheetName.trim().length > 0
        ? raw.defaultSheetName.trim()
        : DEFAULT_SHEET_NAME,
  };
}

async function loadStoredSheetsConfig(): Promise<StoredSheetsConfig> {
  const setting = await prisma.appSetting.findUnique({
    where: { key: SHEETS_CONFIG_KEY },
  });

  return normalizeStoredSheetsConfig(setting?.value);
}

function dedupeLeadIds(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const raw of values) {
    const id = typeof raw === 'string' ? raw.trim() : '';
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    unique.push(id);
  }

  return unique;
}

/**
 * POST /api/v1/leads/export/sheets
 *
 * Resolves the target spreadsheet from the request or stored settings, creates
 * an `ExportHistory` record, and enqueues the append operation on the BullMQ
 * `export-queue`. Returns `202 Accepted` so the dashboard can show progress
 * without waiting for the Google Sheets round-trip.
 */
export async function exportLeadsToSheets(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = sheetsExportRequestSchema.parse(req.body ?? {});
    const createdById = req.user?.id;

    if (!createdById) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const stored = await loadStoredSheetsConfig();
    const spreadsheetId = (
      input.spreadsheetId ||
      stored.spreadsheetId ||
      env.GOOGLE_SHEETS_SPREADSHEET_ID ||
      ''
    ).trim();

    if (!spreadsheetId) {
      next(
        new AppError(
          'A Google Spreadsheet ID is required; configure it in Settings first',
          400,
          'SHEETS_NOT_CONFIGURED'
        )
      );
      return;
    }

    const sheetName =
      (input.sheetName ?? stored.defaultSheetName).trim() || DEFAULT_SHEET_NAME;

    const requestedIds = dedupeLeadIds(input.leadIds ?? []);
    let leadIds: string[];

    if (requestedIds.length > 0) {
      const found = await prisma.lead.findMany({
        where: { id: { in: requestedIds }, createdById },
        select: { id: true },
      });
      const foundIds = new Set(found.map(lead => lead.id));
      leadIds = requestedIds.filter(id => foundIds.has(id));
    } else {
      const found = await prisma.lead.findMany({
        where: buildLeadWhere({ ...input, createdById }),
        select: { id: true },
        orderBy: [{ totalScore: 'desc' }, { id: 'asc' }],
        take: MAX_FILTERED_EXPORT_LEADS,
      });
      leadIds = found.map(lead => lead.id);
    }

    if (leadIds.length === 0) {
      next(
        new AppError(
          'No matching leads found for Google Sheets export',
          400,
          'NO_MATCHING_LEADS'
        )
      );
      return;
    }

    const exportHistory = await new ExportHistoryService(
      prisma
    ).createPendingExport({
      spreadsheetId,
      sheetName,
      createdById,
    });

    try {
      const enqueued = await enqueueExportJob({
        exportHistoryId: exportHistory.id,
        spreadsheetId,
        sheetName,
        leadIds,
        requestedBy: createdById,
        skipDuplicates: input.skipDuplicates,
      });

      setAuditContext(res, {
        entityId: exportHistory.id,
        metadata: {
          format: 'sheets',
          spreadsheetId,
          sheetName,
          totalLeads: leadIds.length,
        },
      });

      res.status(202).json({
        success: true,
        data: {
          exportHistoryId: exportHistory.id,
          spreadsheetId,
          sheetName,
          totalLeads: leadIds.length,
          jobId: enqueued.jobId,
          status: enqueued.status,
        },
      });
    } catch {
      // The export never started, so drop the empty pending history row to
      // avoid polluting the export log. The queue error is the actionable one.
      await Promise.allSettled([
        prisma.exportHistory.delete({ where: { id: exportHistory.id } }),
      ]);

      next(
        new AppError(
          'Export queue is unavailable; the Google Sheets export was not queued',
          503,
          'QUEUE_UNAVAILABLE'
        )
      );
    }
  } catch (error) {
    next(error);
  }
}
