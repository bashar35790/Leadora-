import type { LeadDto } from '@dokanmela/shared';

const FORMULA_INJECTION_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet
 * formula injection characters (=, +, -, @, tab, CR) by prefixing `'`.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  let text = String(value);

  if (FORMULA_INJECTION_PREFIX.test(text)) {
    text = `'${text}`;
  }

  if (/[",\r\n]/.test(text) || text.startsWith(' ') || text.endsWith(' ')) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

const CSV_HEADERS = [
  'ID',
  'Business Name',
  'Category',
  'City',
  'Location',
  'Phone',
  'Facebook URL',
  'Website URL',
  'Website Status',
  'Score',
  'Lead Status',
  'Created At',
];

export function leadsToCsv(leads: LeadDto[]): string {
  const headerRow = CSV_HEADERS.map(escapeCsvCell).join(',');

  const rows = leads.map(lead =>
    [
      lead.id,
      lead.businessName,
      lead.category,
      lead.city ?? '',
      lead.location,
      lead.normalizedPhone ?? '',
      lead.facebookUrl ?? '',
      lead.websiteUrl ?? '',
      lead.websiteStatus,
      lead.totalScore,
      lead.status,
      typeof lead.createdAt === 'string'
        ? lead.createdAt
        : lead.createdAt.toISOString(),
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headerRow, ...rows].join('\r\n');
}

export function downloadLeadsCsv(
  leads: LeadDto[],
  filename = `dokanmela-leads-${new Date().toISOString().slice(0, 10)}.csv`
): void {
  if (leads.length === 0 || typeof window === 'undefined') {
    return;
  }

  // Prepend UTF-8 BOM so Bangla text renders properly in Microsoft Excel
  const csvContent = `\uFEFF${leadsToCsv(leads)}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
