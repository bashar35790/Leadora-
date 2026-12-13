import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  ContactType,
  VerificationStatus,
  prisma,
  type Lead,
  type LeadContact,
  type LeadSource,
} from '@dokanmela/db';
import { leadQuerySchema } from '@dokanmela/shared';
import {
  buildLeadOrderBy,
  buildLeadWhere,
  normalizeBooleanQuery,
} from '../utils/lead-query.js';

export const CSV_STREAM_BATCH_SIZE = 200;

export const CSV_EXPORT_HEADERS = [
  'Business Name',
  'Category',
  'Location',
  'Facebook URL',
  'Website URL',
  'Website Status',
  'Phone',
  'Email',
  'WhatsApp',
  'Lead Score',
  'Lead Status',
  'Source URL',
  'Contact Verification',
  'Date Collected',
] as const;

const FORMULA_INJECTION_PREFIX = /^[=+\-@\t\r]/;

export const csvExportQuerySchema = leadQuerySchema
  .omit({ page: true, limit: true })
  .extend({
    limit: z.coerce.number().int().min(1).max(10000).optional(),
    leadIds: z.preprocess(value => {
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
    }, z.array(z.string().uuid('Each lead ID must be a valid UUID')).max(1000).optional()),
  });

export type CsvExportLeadRecord = Lead & {
  contacts: LeadContact[];
  sources: LeadSource[];
};

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula
 * injection by prefixing values beginning with `=`, `+`, `-`, `@`, tab, or CR
 * with a single quote (`'`).
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let text = value instanceof Date ? value.toISOString() : String(value);

  if (FORMULA_INJECTION_PREFIX.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text) || text.startsWith(' ') || text.endsWith(' ')) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

export function formatCsvRow(cells: readonly unknown[]): string {
  return cells.map(sanitizeCsvCell).join(',');
}

function selectPreferredContact(
  contacts: readonly LeadContact[],
  type: ContactType
): string | null {
  const candidates = contacts.filter(
    contact =>
      contact.type === type &&
      contact.verificationStatus !== VerificationStatus.INVALID
  );

  if (candidates.length === 0) {
    return null;
  }

  const verified = candidates.find(
    contact => contact.verificationStatus === VerificationStatus.VERIFIED
  );
  return (verified ?? candidates[0]).value;
}

function resolveContactVerificationSummary(
  contacts: readonly LeadContact[]
): string {
  if (
    contacts.some(
      contact => contact.verificationStatus === VerificationStatus.VERIFIED
    )
  ) {
    return VerificationStatus.VERIFIED;
  }

  if (
    contacts.some(
      contact => contact.verificationStatus === VerificationStatus.UNVERIFIED
    )
  ) {
    return VerificationStatus.UNVERIFIED;
  }

  if (
    contacts.some(
      contact => contact.verificationStatus === VerificationStatus.INVALID
    )
  ) {
    return VerificationStatus.INVALID;
  }

  return VerificationStatus.NOT_FOUND;
}

export function mapLeadToCsvRow(lead: CsvExportLeadRecord): unknown[] {
  const phone =
    selectPreferredContact(lead.contacts, ContactType.PHONE) ??
    lead.normalizedPhone ??
    '';
  const email = selectPreferredContact(lead.contacts, ContactType.EMAIL) ?? '';
  const whatsapp =
    selectPreferredContact(lead.contacts, ContactType.WHATSAPP) ?? '';
  const sourceUrl =
    lead.sources.find(source => Boolean(source.sourceUrl?.trim()))?.sourceUrl ??
    lead.facebookUrl ??
    lead.websiteUrl ??
    '';
  const contactVerification = resolveContactVerificationSummary(lead.contacts);

  return [
    lead.businessName,
    lead.category,
    lead.location,
    lead.facebookUrl ?? '',
    lead.websiteUrl ?? '',
    lead.websiteStatus,
    phone,
    email,
    whatsapp,
    lead.totalScore,
    lead.status,
    sourceUrl,
    contactVerification,
    lead.createdAt.toISOString(),
  ];
}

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
    const query = csvExportQuerySchema.parse(normalizeBooleanQuery(req.query));
    const where = buildLeadWhere(query);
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
        await writeChunk(res, `${formatCsvRow(CSV_EXPORT_HEADERS)}\r\n`);
      }

      if (batch.length === 0) {
        break;
      }

      const payload = batch
        .map(lead => `${formatCsvRow(mapLeadToCsvRow(lead))}\r\n`)
        .join('');
      await writeChunk(res, payload);

      exportedCount += batch.length;
      cursorId = batch[batch.length - 1].id;

      if (batch.length < take) {
        break;
      }
    }

    if (!res.headersSent) {
      setCsvResponseHeaders(res);
      await writeChunk(res, `${formatCsvRow(CSV_EXPORT_HEADERS)}\r\n`);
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
