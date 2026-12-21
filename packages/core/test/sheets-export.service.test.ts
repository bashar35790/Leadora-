import { describe, expect, it, vi } from 'vitest';
import type { sheets_v4 } from 'googleapis';
import {
  ContactType,
  LeadStatus,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/db';
import {
  SHEETS_EXPORT_HEADERS,
  SheetsExportError,
  SheetsExportService,
  formatSheetA1Range,
  hasMatchingExportHeaders,
  mapLeadToExportRow,
  type ExportableLeadRecord,
} from '../src/services/sheets-export.service.js';

const NOW = new Date('2026-12-13T18:00:00.000Z');

function makeLead(
  overrides: Partial<ExportableLeadRecord> = {}
): ExportableLeadRecord {
  return {
    id: 'lead-1',
    businessName: 'Rongdhonu Boutique',
    category: 'Clothing & Boutique',
    location: 'Dhanmondi, Dhaka',
    facebookUrl: 'https://facebook.com/rongdhonu',
    websiteUrl: null,
    websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
    normalizedPhone: '+8801711001122',
    totalScore: 95,
    status: LeadStatus.NEW,
    createdAt: NOW,
    contacts: [
      {
        type: ContactType.PHONE,
        value: '+8801700000000',
        verificationStatus: VerificationStatus.UNVERIFIED,
        extractedAt: new Date('2026-12-13T17:00:00.000Z'),
      },
      {
        type: ContactType.PHONE,
        value: '+8801711001122',
        verificationStatus: VerificationStatus.VERIFIED,
        extractedAt: new Date('2026-12-13T16:00:00.000Z'),
      },
      {
        type: ContactType.EMAIL,
        value: 'invalid@example.com',
        verificationStatus: VerificationStatus.INVALID,
        extractedAt: NOW,
      },
      {
        type: ContactType.EMAIL,
        value: 'hello@rongdhonu.test',
        verificationStatus: VerificationStatus.VERIFIED,
        extractedAt: NOW,
      },
      {
        type: ContactType.WHATSAPP,
        value: '+8801711001199',
        verificationStatus: VerificationStatus.UNVERIFIED,
        extractedAt: NOW,
      },
    ],
    sources: [
      {
        sourceUrl: 'https://facebook.com/rongdhonu',
        collectedAt: NOW,
      },
    ],
    ...overrides,
  };
}

function createFakeSheetsApi(
  options: {
    existingSheets?: string[];
    headerValues?: unknown[][] | undefined;
    title?: string;
  } = {}
) {
  const existingSheets = options.existingSheets ?? ['Leads'];
  const get = vi.fn(async () => ({
    data: {
      properties: { title: options.title ?? 'DokanMela Leads Sheet' },
      sheets: existingSheets.map(title => ({ properties: { title } })),
    },
  }));
  const batchUpdate = vi.fn(async () => ({ data: {} }));
  const valuesGet = vi.fn(async () => ({
    data: { values: options.headerValues },
  }));
  const valuesUpdate = vi.fn(async () => ({
    data: { updatedRows: 1 },
  }));
  const valuesAppend = vi.fn(async () => ({
    data: {
      updates: {
        updatedRows: 1,
        updatedRange: "'Leads'!A2:N2",
      },
    },
  }));

  const sheetsApi = {
    spreadsheets: {
      get,
      batchUpdate,
      values: {
        get: valuesGet,
        update: valuesUpdate,
        append: valuesAppend,
      },
    },
  } as unknown as sheets_v4.Sheets;

  return {
    sheetsApi,
    spies: { get, batchUpdate, valuesGet, valuesUpdate, valuesAppend },
  };
}

describe('SheetsExportService row mapping and headers', () => {
  it('defines the exact 14 required spreadsheet columns in order', () => {
    expect(SHEETS_EXPORT_HEADERS).toEqual([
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
    ]);
    expect(SHEETS_EXPORT_HEADERS).toHaveLength(14);
  });

  it('maps all 14 lead columns accurately with contact preference and fallbacks', () => {
    const row = mapLeadToExportRow(makeLead());
    expect(row).toEqual([
      'Rongdhonu Boutique',
      'Clothing & Boutique',
      'Dhanmondi, Dhaka',
      'https://facebook.com/rongdhonu',
      '',
      WebsiteStatus.NO_WEBSITE_FOUND,
      '+8801711001122',
      'hello@rongdhonu.test',
      '+8801711001199',
      95,
      LeadStatus.NEW,
      'https://facebook.com/rongdhonu',
      VerificationStatus.VERIFIED,
      '2026-12-13T18:00:00.000Z',
    ]);

    const minimalRow = mapLeadToExportRow(
      makeLead({
        facebookUrl: null,
        websiteUrl: 'https://minimal.test',
        websiteStatus: WebsiteStatus.HAS_WEBSITE,
        normalizedPhone: '+8801811223344',
        contacts: [],
        sources: [],
      })
    );
    expect(minimalRow[3]).toBe('');
    expect(minimalRow[4]).toBe('https://minimal.test');
    expect(minimalRow[6]).toBe('+8801811223344');
    expect(minimalRow[7]).toBe('');
    expect(minimalRow[8]).toBe('');
    expect(minimalRow[11]).toBe('https://minimal.test');
    expect(minimalRow[12]).toBe(VerificationStatus.NOT_FOUND);
  });

  it('escapes sheet names in A1 notation and matches headers case-insensitively', () => {
    expect(formatSheetA1Range("Merchant's Leads", 'A1:N1')).toBe(
      "'Merchant''s Leads'!A1:N1"
    );
    expect(
      hasMatchingExportHeaders(
        SHEETS_EXPORT_HEADERS.map(header => `  ${header.toLowerCase()} `)
      )
    ).toBe(true);
    expect(hasMatchingExportHeaders(['Business Name', 'Category'])).toBe(false);
  });
});

describe('SheetsExportService header initialization and appending', () => {
  it('creates missing tab, writes headers when empty, and appends lead rows', async () => {
    const { sheetsApi, spies } = createFakeSheetsApi({
      existingSheets: ['Sheet1'],
      headerValues: undefined,
    });
    const service = new SheetsExportService({
      sheetsApi,
      env: { USE_MOCK_PROVIDERS: 'false' },
    });

    const result = await service.exportLeads({
      spreadsheetId: 'sheet-abc',
      sheetName: 'Leads',
      leads: [makeLead()],
    });

    expect(spies.batchUpdate).toHaveBeenCalledTimes(1);
    expect(spies.valuesUpdate).toHaveBeenCalledWith({
      spreadsheetId: 'sheet-abc',
      range: "'Leads'!A1:N1",
      valueInputOption: 'RAW',
      requestBody: { values: [[...SHEETS_EXPORT_HEADERS]] },
    });
    expect(spies.valuesAppend).toHaveBeenCalledWith({
      spreadsheetId: 'sheet-abc',
      range: "'Leads'!A:N",
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: { values: [mapLeadToExportRow(makeLead())] },
    });
    expect(result).toMatchObject({
      provider: 'GOOGLE_SHEETS',
      spreadsheetId: 'sheet-abc',
      sheetName: 'Leads',
      headersInitialized: true,
      sheetCreated: true,
      updatedRows: 1,
      leadCount: 1,
      mock: false,
    });
  });

  it('skips header write when matching headers already exist (idempotent)', async () => {
    const { sheetsApi, spies } = createFakeSheetsApi({
      existingSheets: ['Leads'],
      headerValues: [[...SHEETS_EXPORT_HEADERS]],
    });
    const service = new SheetsExportService({
      sheetsApi,
      env: { USE_MOCK_PROVIDERS: 'false' },
    });

    const result = await service.exportLeads({
      spreadsheetId: 'sheet-abc',
      sheetName: 'Leads',
      leads: [makeLead()],
    });

    expect(spies.batchUpdate).not.toHaveBeenCalled();
    expect(spies.valuesUpdate).not.toHaveBeenCalled();
    expect(spies.valuesAppend).toHaveBeenCalledTimes(1);
    expect(result.headersInitialized).toBe(false);
    expect(result.sheetCreated).toBe(false);
  });

  it('rejects sheets that have unexpected non-matching headers in row 1', async () => {
    const { sheetsApi, spies } = createFakeSheetsApi({
      existingSheets: ['Leads'],
      headerValues: [['Wrong Column 1', 'Wrong Column 2']],
    });
    const service = new SheetsExportService({
      sheetsApi,
      env: { USE_MOCK_PROVIDERS: 'false' },
    });

    await expect(
      service.exportLeads({
        spreadsheetId: 'sheet-abc',
        sheetName: 'Leads',
        leads: [makeLead()],
      })
    ).rejects.toThrow(SheetsExportError);
    expect(spies.valuesAppend).not.toHaveBeenCalled();
  });

  it('skips values.append when exporting an empty lead list after ensuring headers', async () => {
    const { sheetsApi, spies } = createFakeSheetsApi({
      existingSheets: ['Leads'],
      headerValues: [[...SHEETS_EXPORT_HEADERS]],
    });
    const service = new SheetsExportService({
      sheetsApi,
      env: { USE_MOCK_PROVIDERS: 'false' },
    });

    const result = await service.exportLeads({
      spreadsheetId: 'sheet-abc',
      leads: [],
    });

    expect(spies.valuesAppend).not.toHaveBeenCalled();
    expect(result.updatedRows).toBe(0);
    expect(result.leadCount).toBe(0);
  });

  it('supports mock mode idempotent header initialization and connection testing', async () => {
    const service = new SheetsExportService({
      env: {
        USE_MOCK_PROVIDERS: 'true',
        GOOGLE_SHEETS_SPREADSHEET_ID: 'mock-sheet-1',
      },
    });

    const conn = await service.testConnection({
      spreadsheetId: 'mock-sheet-1',
      sheetName: 'Leads',
    });
    expect(conn.connected).toBe(true);
    expect(conn.mock).toBe(true);

    const first = await service.exportLeads({ leads: [makeLead()] });
    const second = await service.exportLeads({
      leads: [makeLead({ id: 'lead-2', businessName: 'Maya Cosmetics' })],
    });

    expect(first.headersInitialized).toBe(true);
    expect(second.headersInitialized).toBe(false);
    expect(service.getMockSheetRows('mock-sheet-1', 'Leads')).toHaveLength(3);
  });
});
