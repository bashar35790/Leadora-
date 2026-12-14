import { describe, expect, it, vi } from 'vitest';
import type { sheets_v4 } from 'googleapis';
import {
  ContactType,
  LeadStatus,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/db';
import {
  CSV_EXPORT_HEADERS,
  CSV_LINE_ENDING,
  formatCsvRow,
  mapLeadToCsvRow,
  sanitizeCsvCell,
  serializeCsvHeader,
  serializeCsvRows,
} from '../src/services/csv-export.service.js';
import {
  SHEETS_EXPORT_HEADERS,
  SheetsExportService,
  formatSheetA1Range,
  type ExportableLeadRecord,
} from '../src/services/sheets-export.service.js';

const NOW = new Date('2026-12-13T18:00:00.000Z');

function makeLead(
  overrides: Partial<ExportableLeadRecord> = {}
): ExportableLeadRecord {
  return {
    id: 'lead-1',
    businessName: '=HYPERLINK("http://evil.test","Rongdhonu")',
    category: '@Clothing',
    location: '-Dhanmondi, Dhaka',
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
  const valuesUpdate = vi.fn(async () => ({ data: { updatedRows: 1 } }));
  const valuesAppend = vi.fn(async () => ({
    data: {
      updates: {
        updatedRows: 2,
        updatedRange: "'Leads'!A2:N3",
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

describe('CSV export serialization', () => {
  it('emits the exact 14-column header row with CRLF line endings', () => {
    expect(CSV_EXPORT_HEADERS).toEqual([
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
    expect(serializeCsvHeader()).toBe(
      `${CSV_EXPORT_HEADERS.join(',')}${CSV_LINE_ENDING}`
    );
  });

  it('neutralizes every spreadsheet formula-injection trigger with a quote prefix', () => {
    expect(sanitizeCsvCell('=HYPERLINK("http://evil.test")')).toBe(
      `"'=HYPERLINK(""http://evil.test"")"`
    );
    expect(sanitizeCsvCell('+8801711001122')).toBe(`'+8801711001122`);
    expect(sanitizeCsvCell('-2+3')).toBe(`'-2+3`);
    expect(sanitizeCsvCell('@SUM(A1:A5)')).toBe(`'@SUM(A1:A5)`);
    expect(sanitizeCsvCell('\t=1+1')).toBe(`'\t=1+1`);
    expect(sanitizeCsvCell('\r=1+1')).toBe(`"'\r=1+1"`);
  });

  it('escapes commas, quotes, whitespace, dates, and empty cells per RFC 4180', () => {
    expect(sanitizeCsvCell(null)).toBe('');
    expect(sanitizeCsvCell(undefined)).toBe('');
    expect(sanitizeCsvCell(NOW)).toBe('2026-12-13T18:00:00.000Z');
    expect(sanitizeCsvCell('Dhaka, Bangladesh')).toBe('"Dhaka, Bangladesh"');
    expect(sanitizeCsvCell('Say "Hi"')).toBe('"Say ""Hi"""');
    expect(sanitizeCsvCell(' padded ')).toBe('" padded "');
    expect(sanitizeCsvCell('line\nbreak')).toBe('"line\nbreak"');
    expect(formatCsvRow(['A', '=B1', 'C, D', ''])).toBe(`A,'=B1,"C, D",`);
  });

  it('streams a batch as CRLF-delimited, fully mapped rows', () => {
    const batch = [
      makeLead(),
      makeLead({
        id: 'lead-2',
        businessName: 'Maya Cosmetics',
        category: 'Cosmetics',
        location: 'Chattogram',
        facebookUrl: 'https://facebook.com/mayacosmetics',
        totalScore: 70,
        status: LeadStatus.REVIEWED,
        contacts: [],
        sources: [],
      }),
    ];

    const payload = serializeCsvRows(batch);
    expect(payload.endsWith(CSV_LINE_ENDING)).toBe(true);

    const rows = payload.trimEnd().split(CSV_LINE_ENDING);
    expect(rows).toHaveLength(2);

    const [first, second] = rows;
    expect(first).toContain(
      `"'=HYPERLINK(""http://evil.test"",""Rongdhonu"")"`
    );
    expect(first).toContain(`'@Clothing`);
    expect(first).toContain(`"'-Dhanmondi, Dhaka"`);
    expect(first).toContain(`'+8801711001122`);
    expect(first).toContain(`hello@rongdhonu.test`);
    expect(first).toContain(`,95,NEW,https://facebook.com/rongdhonu,VERIFIED,`);
    expect(first).not.toContain('+8801700000000');

    expect(second).toContain('Maya Cosmetics,Cosmetics,Chattogram');
    expect(second).toContain(
      ',70,REVIEWED,https://facebook.com/mayacosmetics,NOT_FOUND,'
    );
  });

  it('maps a lead into exactly 14 ordered CSV cells', () => {
    const row = mapLeadToCsvRow(makeLead());

    expect(row).toHaveLength(14);
    expect(row[0]).toBe('=HYPERLINK("http://evil.test","Rongdhonu")');
    expect(row[6]).toBe('+8801711001122');
    expect(row[7]).toBe('hello@rongdhonu.test');
    expect(row[9]).toBe(95);
    expect(row[12]).toBe(VerificationStatus.VERIFIED);
    expect(serializeCsvRows([])).toBe('');
  });
});

describe('Sheets export with a mocked Google Sheets API', () => {
  it('initializes the 14 headers and appends every row in the batch', async () => {
    const { sheetsApi, spies } = createFakeSheetsApi({
      existingSheets: ['Sheet1'],
      headerValues: undefined,
    });
    const service = new SheetsExportService({
      sheetsApi,
      env: { USE_MOCK_PROVIDERS: 'false' },
    });

    const leads = [
      makeLead(),
      makeLead({ id: 'lead-2', businessName: 'Maya Cosmetics' }),
    ];
    const result = await service.exportLeads({
      spreadsheetId: 'sheet-abc',
      sheetName: 'Leads',
      leads,
    });

    expect(spies.batchUpdate).toHaveBeenCalledTimes(1);
    expect(spies.valuesUpdate).toHaveBeenCalledWith({
      spreadsheetId: 'sheet-abc',
      range: "'Leads'!A1:N1",
      valueInputOption: 'RAW',
      requestBody: { values: [[...SHEETS_EXPORT_HEADERS]] },
    });
    expect(spies.valuesAppend).toHaveBeenCalledTimes(1);
    expect(spies.valuesAppend).toHaveBeenCalledWith({
      spreadsheetId: 'sheet-abc',
      range: "'Leads'!A:N",
      valueInputOption: 'RAW',
      insertDataOption: 'INSERT_ROWS',
      requestBody: {
        values: leads.map(lead => mapLeadToCsvRow(lead)),
      },
    });

    expect(result).toMatchObject({
      provider: 'GOOGLE_SHEETS',
      spreadsheetId: 'sheet-abc',
      sheetName: 'Leads',
      headersInitialized: true,
      sheetCreated: true,
      updatedRows: 2,
      updatedRange: "'Leads'!A2:N3",
      leadCount: 2,
      mock: false,
    });
  });

  it('keeps appends idempotent when the header row already matches', async () => {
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
      leads: [makeLead()],
    });

    expect(spies.valuesUpdate).not.toHaveBeenCalled();
    expect(spies.valuesAppend).toHaveBeenCalledTimes(1);
    expect(result.headersInitialized).toBe(false);
    expect(result.sheetCreated).toBe(false);
  });

  it('reports connectivity and whether the target tab exists', async () => {
    const { sheetsApi } = createFakeSheetsApi({
      existingSheets: ['Leads'],
      title: 'Sales Pipeline',
    });
    const service = new SheetsExportService({
      sheetsApi,
      env: { USE_MOCK_PROVIDERS: 'false' },
    });

    const result = await service.testConnection({
      spreadsheetId: 'sheet-abc',
      sheetName: 'Leads',
    });

    expect(result).toMatchObject({
      connected: true,
      mock: false,
      spreadsheetId: 'sheet-abc',
      sheetName: 'Leads',
      title: 'Sales Pipeline',
    });
    expect(result.message).toContain('Sales Pipeline');
  });

  it('supports offline mock appends without touching the Google API', async () => {
    const service = new SheetsExportService({
      env: {
        USE_MOCK_PROVIDERS: 'true',
        GOOGLE_SHEETS_SPREADSHEET_ID: 'mock-sheet-1',
      },
    });

    await service.exportLeads({ leads: [makeLead()] });
    const second = await service.exportLeads({
      leads: [makeLead({ id: 'lead-2', businessName: 'Maya Cosmetics' })],
    });

    expect(second.mock).toBe(true);
    // 1 header row + 2 data rows
    expect(service.getMockSheetRows('mock-sheet-1', 'Leads')).toHaveLength(3);
  });

  it('escapes A1 sheet names containing apostrophes', () => {
    expect(formatSheetA1Range("Merchant's Leads", 'A1:N1')).toBe(
      "'Merchant''s Leads'!A1:N1"
    );
  });
});
