import type { sheets_v4 } from 'googleapis';
import {
  ContactType,
  VerificationStatus,
  type Lead,
  type LeadContact,
  type LeadSource,
} from '@dokanmela/db';
import {
  GoogleSheetsClientService,
  GOOGLE_SHEETS_SPREADSHEET_ID_ENV,
} from '../providers/sheets/google-sheets.client.js';
import type {
  SheetsAppendInput,
  SheetsAppendResult,
  SheetsProvider,
  SheetsRow,
  SheetsTestConnectionInput,
  SheetsTestConnectionResult,
} from '../providers/sheets/sheets.interface.js';
import { parseUseMockProviders } from '../providers/provider.factory.js';

export const SHEETS_EXPORT_PROVIDER_NAME = 'GOOGLE_SHEETS';
export const MOCK_SHEETS_PROVIDER_NAME = 'MOCK_GOOGLE_SHEETS';
export const DEFAULT_SHEET_NAME = 'Leads';

/**
 * Exact 14-column header contract shared across Google Sheets and CSV exports.
 */
export const LEAD_EXPORT_HEADERS = [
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

export const SHEETS_EXPORT_HEADERS = LEAD_EXPORT_HEADERS;

export class SheetsExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SheetsExportError';
  }
}

export type ExportableLeadRecord = Pick<
  Lead,
  | 'id'
  | 'businessName'
  | 'category'
  | 'location'
  | 'facebookUrl'
  | 'websiteUrl'
  | 'websiteStatus'
  | 'normalizedPhone'
  | 'totalScore'
  | 'status'
  | 'createdAt'
> & {
  contacts?: readonly Pick<
    LeadContact,
    'type' | 'value' | 'verificationStatus' | 'extractedAt'
  >[];
  sources?: readonly Pick<LeadSource, 'sourceUrl' | 'collectedAt'>[];
};

export interface EnsureSheetHeadersInput {
  spreadsheetId: string;
  sheetName?: string;
}

export interface EnsureSheetHeadersResult {
  spreadsheetId: string;
  sheetName: string;
  headersInitialized: boolean;
  sheetCreated: boolean;
  mock: boolean;
}

export interface ExportLeadsToSheetsInput {
  spreadsheetId?: string;
  sheetName?: string;
  leads: readonly ExportableLeadRecord[];
}

export interface ExportLeadsToSheetsResult extends SheetsAppendResult {
  headersInitialized: boolean;
  sheetCreated: boolean;
  leadCount: number;
}

export interface SheetsExportServiceOptions {
  client?: GoogleSheetsClientService;
  sheetsApi?: sheets_v4.Sheets;
  env?: NodeJS.ProcessEnv;
  useMock?: boolean;
}

function requireNonEmpty(
  value: string | null | undefined,
  label: string
): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    throw new SheetsExportError(
      `${label} is required for Google Sheets export`
    );
  }
  return trimmed;
}

function normalizeSheetName(sheetName?: string | null): string {
  const trimmed = typeof sheetName === 'string' ? sheetName.trim() : '';
  return trimmed || DEFAULT_SHEET_NAME;
}

/**
 * Formats an A1 range with single-quoted sheet names (`'` escaped as `''`) so
 * spaces or special characters in tab names never break the Sheets API.
 */
export function formatSheetA1Range(sheetName: string, cells: string): string {
  const escaped = sheetName.replace(/'/g, "''");
  return `'${escaped}'!${cells}`;
}

function selectPreferredContact(
  contacts: readonly Pick<
    LeadContact,
    'type' | 'value' | 'verificationStatus' | 'extractedAt'
  >[],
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

  const ordered = [...candidates].sort((a, b) => {
    const aVerified =
      a.verificationStatus === VerificationStatus.VERIFIED ? 1 : 0;
    const bVerified =
      b.verificationStatus === VerificationStatus.VERIFIED ? 1 : 0;
    if (aVerified !== bVerified) {
      return bVerified - aVerified;
    }
    return (
      new Date(b.extractedAt).getTime() - new Date(a.extractedAt).getTime()
    );
  });

  return ordered[0].value;
}

function resolveContactVerificationSummary(
  contacts: readonly Pick<LeadContact, 'verificationStatus'>[]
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

function resolvePrimarySourceUrl(lead: ExportableLeadRecord): string {
  const sources = [...(lead.sources ?? [])].sort(
    (a, b) =>
      new Date(b.collectedAt).getTime() - new Date(a.collectedAt).getTime()
  );

  return (
    sources.find(source => Boolean(source.sourceUrl?.trim()))?.sourceUrl ??
    lead.facebookUrl ??
    lead.websiteUrl ??
    ''
  );
}

/**
 * Maps a lead record (with optional contacts and sources) onto the canonical
 * 14-column export tuple.
 */
export function mapLeadToExportRow(lead: ExportableLeadRecord): SheetsRow {
  const contacts = lead.contacts ?? [];
  const phone =
    selectPreferredContact(contacts, ContactType.PHONE) ??
    lead.normalizedPhone ??
    '';
  const email = selectPreferredContact(contacts, ContactType.EMAIL) ?? '';
  const whatsapp = selectPreferredContact(contacts, ContactType.WHATSAPP) ?? '';
  const sourceUrl = resolvePrimarySourceUrl(lead);
  const contactVerification = resolveContactVerificationSummary(contacts);
  const collectedAt =
    lead.createdAt instanceof Date
      ? lead.createdAt.toISOString()
      : new Date(lead.createdAt).toISOString();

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
    collectedAt,
  ];
}

export function hasMatchingExportHeaders(
  headerRow: readonly unknown[] | undefined
): boolean {
  if (!headerRow || headerRow.length < SHEETS_EXPORT_HEADERS.length) {
    return false;
  }

  return SHEETS_EXPORT_HEADERS.every((expected, index) => {
    const actual = headerRow[index];
    return (
      typeof actual === 'string' &&
      actual.trim().toLowerCase() === expected.toLowerCase()
    );
  });
}

function isRowEmpty(row: readonly unknown[] | undefined): boolean {
  if (!row || row.length === 0) {
    return true;
  }
  return row.every(
    cell => cell === null || cell === undefined || String(cell).trim() === ''
  );
}

/**
 * Coordinates Google Sheets header verification/initialization and idempotent
 * row appending using the 14 canonical lead columns.
 */
export class SheetsExportService implements SheetsProvider {
  readonly name: string;

  private readonly env: NodeJS.ProcessEnv;
  private readonly useMock: boolean;
  private readonly clientService: GoogleSheetsClientService;
  private readonly injectedSheetsApi: sheets_v4.Sheets | undefined;
  private readonly mockSheets = new Map<string, SheetsRow[]>();

  constructor(options: SheetsExportServiceOptions = {}) {
    this.env = options.env ?? process.env;
    this.injectedSheetsApi = options.sheetsApi;
    this.clientService =
      options.client ?? new GoogleSheetsClientService({ env: this.env });
    this.useMock =
      options.sheetsApi !== undefined
        ? false
        : (options.useMock ??
          parseUseMockProviders(this.env.USE_MOCK_PROVIDERS));
    this.name = this.useMock
      ? MOCK_SHEETS_PROVIDER_NAME
      : SHEETS_EXPORT_PROVIDER_NAME;
  }

  async testConnection(
    input: SheetsTestConnectionInput
  ): Promise<SheetsTestConnectionResult> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);

    if (this.useMock) {
      return {
        provider: this.name,
        connected: true,
        mock: true,
        spreadsheetId,
        sheetName,
        title: `Mock Spreadsheet (${spreadsheetId})`,
        message:
          'Mock provider mode enabled; spreadsheet connectivity simulated.',
      };
    }

    const api = this.getSheetsApi();
    const metadata = await api.spreadsheets.get({
      spreadsheetId,
      fields: 'properties.title,sheets.properties.title',
    });

    const title = metadata.data.properties?.title ?? null;
    const sheetExists = (metadata.data.sheets ?? []).some(
      sheet => sheet.properties?.title === sheetName
    );

    return {
      provider: this.name,
      connected: true,
      mock: false,
      spreadsheetId,
      sheetName,
      title,
      message: sheetExists
        ? `Connected to "${title ?? spreadsheetId}" (${sheetName}).`
        : `Connected to "${title ?? spreadsheetId}". Sheet "${sheetName}" will be initialized on export.`,
    };
  }

  async ensureHeaders(
    input: EnsureSheetHeadersInput
  ): Promise<EnsureSheetHeadersResult> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);

    if (this.useMock) {
      return this.ensureMockHeaders(spreadsheetId, sheetName);
    }

    const api = this.getSheetsApi();
    const sheetCreated = await this.ensureSheetTabExists(
      api,
      spreadsheetId,
      sheetName
    );

    const headerRange = formatSheetA1Range(sheetName, 'A1:N1');
    const existing = await api.spreadsheets.values.get({
      spreadsheetId,
      range: headerRange,
    });

    const firstRow = existing.data.values?.[0];

    if (isRowEmpty(firstRow)) {
      await api.spreadsheets.values.update({
        spreadsheetId,
        range: headerRange,
        valueInputOption: 'RAW',
        requestBody: {
          values: [[...SHEETS_EXPORT_HEADERS]],
        },
      });

      return {
        spreadsheetId,
        sheetName,
        headersInitialized: true,
        sheetCreated,
        mock: false,
      };
    }

    if (!hasMatchingExportHeaders(firstRow)) {
      throw new SheetsExportError(
        `Sheet "${sheetName}" already contains unexpected headers in row 1`
      );
    }

    return {
      spreadsheetId,
      sheetName,
      headersInitialized: false,
      sheetCreated,
      mock: false,
    };
  }

  async appendRows(
    input: SheetsAppendInput
  ): Promise<
    SheetsAppendResult & { headersInitialized: boolean; sheetCreated: boolean }
  > {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId,
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);
    const headerStatus = await this.ensureHeaders({ spreadsheetId, sheetName });

    if (input.rows.length === 0) {
      return {
        provider: this.name,
        spreadsheetId,
        sheetName,
        updatedRows: 0,
        updatedRange: null,
        mock: this.useMock,
        headersInitialized: headerStatus.headersInitialized,
        sheetCreated: headerStatus.sheetCreated,
      };
    }

    if (this.useMock) {
      const key = `${spreadsheetId}::${sheetName}`;
      const rows = this.mockSheets.get(key) ?? [[...SHEETS_EXPORT_HEADERS]];
      const startRow = rows.length + 1;
      rows.push(...input.rows);
      this.mockSheets.set(key, rows);

      return {
        provider: this.name,
        spreadsheetId,
        sheetName,
        updatedRows: input.rows.length,
        updatedRange: formatSheetA1Range(
          sheetName,
          `A${startRow}:N${rows.length}`
        ),
        mock: true,
        headersInitialized: headerStatus.headersInitialized,
        sheetCreated: headerStatus.sheetCreated,
      };
    }

    const api = this.getSheetsApi();
    const response = await api.spreadsheets.values.append({
      spreadsheetId,
      range: formatSheetA1Range(sheetName, 'A:N'),
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: {
        values: input.rows,
      },
    });

    const updatedRows = response.data.updates?.updatedRows ?? input.rows.length;
    const updatedRange = response.data.updates?.updatedRange ?? null;

    return {
      provider: this.name,
      spreadsheetId,
      sheetName,
      updatedRows,
      updatedRange,
      mock: false,
      headersInitialized: headerStatus.headersInitialized,
      sheetCreated: headerStatus.sheetCreated,
    };
  }

  async exportLeads(
    input: ExportLeadsToSheetsInput
  ): Promise<ExportLeadsToSheetsResult> {
    const spreadsheetId = requireNonEmpty(
      input.spreadsheetId ?? this.env[GOOGLE_SHEETS_SPREADSHEET_ID_ENV],
      'Spreadsheet ID'
    );
    const sheetName = normalizeSheetName(input.sheetName);
    const rows = input.leads.map(mapLeadToExportRow);

    const result = await this.appendRows({
      spreadsheetId,
      sheetName,
      rows,
    });

    return {
      ...result,
      leadCount: input.leads.length,
    };
  }

  /** Exposes simulated rows in mock mode for verification and testing. */
  getMockSheetRows(
    spreadsheetId: string,
    sheetName = DEFAULT_SHEET_NAME
  ): SheetsRow[] {
    const key = `${spreadsheetId.trim()}::${normalizeSheetName(sheetName)}`;
    return [...(this.mockSheets.get(key) ?? [])];
  }

  private getSheetsApi(): sheets_v4.Sheets {
    return this.injectedSheetsApi ?? this.clientService.getClient();
  }

  private async ensureSheetTabExists(
    api: sheets_v4.Sheets,
    spreadsheetId: string,
    sheetName: string
  ): Promise<boolean> {
    const metadata = await api.spreadsheets.get({
      spreadsheetId,
      fields: 'sheets.properties.title',
    });

    const exists = (metadata.data.sheets ?? []).some(
      sheet => sheet.properties?.title === sheetName
    );

    if (exists) {
      return false;
    }

    await api.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            addSheet: {
              properties: { title: sheetName },
            },
          },
        ],
      },
    });

    return true;
  }

  private ensureMockHeaders(
    spreadsheetId: string,
    sheetName: string
  ): EnsureSheetHeadersResult {
    const key = `${spreadsheetId}::${sheetName}`;
    const existing = this.mockSheets.get(key);

    if (!existing || existing.length === 0) {
      this.mockSheets.set(key, [[...SHEETS_EXPORT_HEADERS]]);
      return {
        spreadsheetId,
        sheetName,
        headersInitialized: true,
        sheetCreated: !existing,
        mock: true,
      };
    }

    if (!hasMatchingExportHeaders(existing[0])) {
      throw new SheetsExportError(
        `Sheet "${sheetName}" already contains unexpected headers in row 1`
      );
    }

    return {
      spreadsheetId,
      sheetName,
      headersInitialized: false,
      sheetCreated: false,
      mock: true,
    };
  }
}
