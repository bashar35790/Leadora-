import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  CSV_EXPORT_HEADERS,
  formatCsvRow,
  mapLeadToCsvRow,
  sanitizeCsvCell,
  serializeCsvHeader,
  serializeCsvRows,
} from '@dokanmela/core';
import {
  prisma,
  type Lead,
  type LeadContact,
  type LeadSource,
} from '@dokanmela/db';
import { leadQuerySchema } from '@dokanmela/shared';
import { AppError } from '../middleware/errorHandler.js';
import {
  buildLeadOrderBy,
  buildLeadWhere,
  normalizeBooleanQuery,
} from '../utils/lead-query.js';

export { CSV_EXPORT_HEADERS, formatCsvRow, mapLeadToCsvRow, sanitizeCsvCell };

export const CSV_STREAM_BATCH_SIZE = 200;

export const csvExportQuerySchema = leadQuerySchema
  .omit({ page: true, limit: true })
  .extend({
    limit: z.coerce.number().int().min(1).max(10000).optional(),
    leadIds: z.preprocess(
      value => {
        if (value === undefined || value === null || value === '') {
          return undefined;
        }
        if (Array.isArray(value)) {
          return value
            .flatMap(item => String(item).split(','))
            .map(item => item.trim())
            .filter(Boolean);
        }
        if (typeof value === 'string') {
          return value
            .split(',')
            .map(item => item.trim())
            .filter(Boolean);
        }
        return value;
      },
      z
        .array(z.string().uuid('Each lead ID must be a valid UUID'))
        .max(1000)
        .optional()
    ),
  });

export type CsvExportLeadRecord = Lead & {
  contacts: LeadContact[];
  sources: LeadSource[];
};

function setCsvResponseHeaders(res: Response, now = new Date()): void {
  const filename = `dokanmela-leads-${now.toISOString().slice(0, 10)}.csv`;
  res.status(200);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
}

async function writeChunk(res: Response, chunk: string): Promise<void> {
  if (res.destroyed) {
    return;
  }

  const canContinue = res.write(chunk);
  if (canContinue) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('error', onError);
      res.off('close', onClose);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      resolve();
    };

    res.once('drain', onDrain);
    res.once('error', onError);
    res.once('close', onClose);
  });
}

export async function exportLeadsCsv(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const query = csvExportQuerySchema.parse(normalizeBooleanQuery(req.query));
    const where = buildLeadWhere({ ...query, createdById: userId });
    const orderBy = buildLeadOrderBy(query);

    let cursorId: string | undefined;
    let exportedCount = 0;

    while (true) {
      if (req.destroyed || res.destroyed) {
        return;
      }

      const remaining =
        query.limit !== undefined
          ? query.limit - exportedCount
          : CSV_STREAM_BATCH_SIZE;
      if (remaining <= 0) {
        break;
      }

      const take = Math.min(CSV_STREAM_BATCH_SIZE, remaining);
      const batch = await prisma.lead.findMany({
        where,
        orderBy,
        take,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
        include: {
          contacts: {
            orderBy: { extractedAt: 'desc' },
          },
          sources: {
            orderBy: { collectedAt: 'desc' },
          },
        },
      });

      if (!res.headersSent) {
        setCsvResponseHeaders(res);
        await writeChunk(res, serializeCsvHeader());
      }

      if (batch.length === 0) {
        break;
      }

      await writeChunk(res, serializeCsvRows(batch));

      exportedCount += batch.length;
      cursorId = batch[batch.length - 1].id;

      if (batch.length < take) {
        break;
      }
    }

    if (!res.headersSent) {
      setCsvResponseHeaders(res);
      await writeChunk(res, serializeCsvHeader());
    }

    res.end();
  } catch (error) {
    if (res.headersSent) {
      console.error('[CSV Export Stream Error]:', error);
      res.destroy(error instanceof Error ? error : new Error(String(error)));
      return;
    }

    next(error);
  }
}
