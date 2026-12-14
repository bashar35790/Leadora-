import {
  LEAD_EXPORT_HEADERS,
  mapLeadToExportRow,
  type ExportableLeadRecord,
} from './sheets-export.service.js';

/**
 * The CSV export must use exactly the same 14-column contract as Google Sheets
 * so a dashboard export and a spreadsheet append stay interchangeable.
 */
export const CSV_EXPORT_HEADERS = LEAD_EXPORT_HEADERS;

export const CSV_LINE_ENDING = '\r\n';

/**
 * Spreadsheet apps treat these leading characters as formula syntax. Prefixing
 * with a single quote forces the cell to be stored as literal text.
 */
const FORMULA_INJECTION_PREFIX = /^[=+\-@\t\r]/;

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

export function mapLeadToCsvRow(lead: ExportableLeadRecord): unknown[] {
  return mapLeadToExportRow(lead);
}

/** Header line, including the trailing CRLF required by the stream writer. */
export function serializeCsvHeader(): string {
  return `${formatCsvRow(CSV_EXPORT_HEADERS)}${CSV_LINE_ENDING}`;
}

/**
 * Serializes a streamed batch of leads into CRLF-delimited CSV rows. The API
 * writes each batch as it pages through PostgreSQL so large exports never
 * buffer the full result set in memory.
 */
export function serializeCsvRows(
  leads: readonly ExportableLeadRecord[]
): string {
  return leads
    .map(lead => `${formatCsvRow(mapLeadToCsvRow(lead))}${CSV_LINE_ENDING}`)
    .join('');
}
