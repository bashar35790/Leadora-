import {
  ExportHistoryService,
  SheetsExportService,
  type ExportableLeadRecord,
} from '@dokanmela/core';
import { prisma as defaultPrisma, type PrismaClient } from '@dokanmela/db';
import { Worker, type ConnectionOptions, type Job } from 'bullmq';
import { WORKER_QUEUES } from '../queues/index.js';

export interface ExportJobPayload {
  exportHistoryId: string;
  spreadsheetId?: string;
  sheetName?: string;
  leadIds: string[];
  requestedBy?: string | null;
  skipDuplicates?: boolean;
}

export interface ExportProcessorResult {
  exportHistoryId: string;
  spreadsheetId: string;
  sheetName: string;
  totalExported: number;
  exportedLeadIds: string[];
  skippedLeadIds: string[];
  updatedRange: string | null;
  mock: boolean;
}

export interface ExportProcessorDependencies {
  client?: PrismaClient;
  sheetsService?: Pick<SheetsExportService, 'exportLeads'>;
  exportHistoryService?: ExportHistoryService;
  env?: NodeJS.ProcessEnv;
}

export interface ExportProcessContext {
  attemptNumber?: number;
  reportProgress?: (progress: number) => Promise<void> | void;
  now?: Date;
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
 * Executes asynchronous Google Sheets exports queued by `POST /api/v1/leads/export/sheets`.
 *
 * Uses `ExportHistoryService` + `SheetsExportService` to filter out previously
 * exported leads, ensure the 14 canonical header columns exist, append rows,
 * finalize `ExportHistory` / `ExportLeadItem`, and write an audit log entry.
 */
export class ExportProcessor {
  private readonly client: PrismaClient;
  private readonly sheetsService: Pick<SheetsExportService, 'exportLeads'>;
  private readonly exportHistoryService: ExportHistoryService;

  constructor(deps: ExportProcessorDependencies = {}) {
    const env = deps.env ?? process.env;
    this.client = deps.client ?? defaultPrisma;
    this.sheetsService = deps.sheetsService ?? new SheetsExportService({ env });
    this.exportHistoryService =
      deps.exportHistoryService ?? new ExportHistoryService(this.client);
  }

  async process(
    payload: ExportJobPayload,
    context: ExportProcessContext = {}
  ): Promise<ExportProcessorResult> {
    const exportHistoryId = payload.exportHistoryId?.trim();
    if (!exportHistoryId) {
      throw new Error('exportHistoryId is required to process export job');
    }

    const history = await this.client.exportHistory.findUnique({
      where: { id: exportHistoryId },
    });

    if (!history) {
      throw new Error(`ExportHistory not found: ${exportHistoryId}`);
    }

    const now = context.now ?? new Date();
    const spreadsheetId =
      payload.spreadsheetId?.trim() || history.spreadsheetId;
    const sheetName = payload.sheetName?.trim() || history.sheetName;
    const requestedBy = payload.requestedBy?.trim() || history.createdById;
    const orderedIds = dedupeLeadIds(payload.leadIds ?? []);

    await context.reportProgress?.(25);

    const ownerId = history.createdById ?? payload.requestedBy?.trim() ?? null;

    const fetchedLeads =
      orderedIds.length > 0
        ? await this.client.lead.findMany({
            where: {
              id: { in: orderedIds },
              ...(ownerId ? { createdById: ownerId } : {}),
            },
            include: {
              contacts: { orderBy: { extractedAt: 'desc' } },
              sources: { orderBy: { collectedAt: 'desc' } },
            },
          })
        : [];

    const byId = new Map<string, ExportableLeadRecord>(
      fetchedLeads.map(lead => [lead.id, lead])
    );
    const orderedLeads = orderedIds
      .map(id => byId.get(id))
      .filter((lead): lead is ExportableLeadRecord => Boolean(lead));

    const outcome = await this.exportHistoryService.executeTrackedSheetsExport({
      exportId: exportHistoryId,
      spreadsheetId,
      sheetName,
      createdById: requestedBy,
      leads: orderedLeads,
      sheetsService: this.sheetsService,
      skipDuplicates: payload.skipDuplicates ?? true,
      now,
    });

    await context.reportProgress?.(80);

    if (outcome.totalExported > 0) {
      await this.recordAuditActivity({
        exportHistoryId,
        userId: requestedBy,
        spreadsheetId,
        sheetName,
        totalExported: outcome.totalExported,
        skippedCount: outcome.skippedLeadIds.length,
      });
    }

    await context.reportProgress?.(100);

    return {
      exportHistoryId,
      spreadsheetId,
      sheetName,
      totalExported: outcome.totalExported,
      exportedLeadIds: outcome.exportedLeadIds,
      skippedLeadIds: outcome.skippedLeadIds,
      updatedRange: outcome.sheetsResult?.updatedRange ?? null,
      mock: outcome.sheetsResult?.mock ?? false,
    };
  }

  private async recordAuditActivity(input: {
    exportHistoryId: string;
    userId: string | null;
    spreadsheetId: string;
    sheetName: string;
    totalExported: number;
    skippedCount: number;
  }): Promise<void> {
    const actor = input.userId
      ? await this.client.user.findUnique({
          where: { id: input.userId },
          select: { id: true },
        })
      : null;

    await this.client.activityLog.create({
      data: {
        userId: actor?.id ?? null,
        action: 'LEADS_EXPORTED',
        entityType: 'EXPORT',
        entityId: input.exportHistoryId,
        metadata: {
          spreadsheetId: input.spreadsheetId,
          sheetName: input.sheetName,
          totalExported: input.totalExported,
          skippedCount: input.skippedCount,
        },
      },
    });
  }
}

export function createExportWorker(
  connection: ConnectionOptions,
  deps: ExportProcessorDependencies = {},
  concurrency = 2
): Worker<ExportJobPayload, ExportProcessorResult> {
  const processor = new ExportProcessor(deps);

  return new Worker<ExportJobPayload, ExportProcessorResult>(
    WORKER_QUEUES.EXPORT,
    async (job: Job<ExportJobPayload>) =>
      processor.process(job.data, {
        attemptNumber: job.attemptsMade + 1,
        reportProgress: async progress => {
          await job.updateProgress(progress);
        },
      }),
    {
      connection,
      concurrency,
    }
  );
}
