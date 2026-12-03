export type SheetsCellValue = string | number | boolean | null;

export type SheetsRow = SheetsCellValue[];

export interface SheetsAppendInput {
  spreadsheetId: string;
  sheetName: string;
  rows: SheetsRow[];
}

export interface SheetsAppendResult {
  provider: string;
  spreadsheetId: string;
  sheetName: string;
  updatedRows: number;
  updatedRange?: string | null;
  mock: boolean;
}

export interface SheetsTestConnectionInput {
  spreadsheetId: string;
  sheetName?: string;
}

export interface SheetsTestConnectionResult {
  provider: string;
  connected: boolean;
  mock: boolean;
  spreadsheetId: string;
  sheetName?: string | null;
  title?: string | null;
  message?: string | null;
}

export interface SheetsProvider {
  readonly name: string;
  testConnection(
    input: SheetsTestConnectionInput
  ): Promise<SheetsTestConnectionResult>;
  appendRows(input: SheetsAppendInput): Promise<SheetsAppendResult>;
}
