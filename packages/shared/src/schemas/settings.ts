import { z } from 'zod';

export const updateAppSettingsSchema = z.object({
  outreachLanguage: z.enum(['bn', 'en']).optional(),
  sheetsSpreadsheetId: z.string().trim().optional(),
  sheetsDefaultSheetName: z.string().trim().optional(),
});

export const testSheetsConnectionSchema = z.object({
  spreadsheetId: z
    .string({ required_error: 'Spreadsheet ID is required' })
    .trim()
    .min(5, 'Spreadsheet ID must be at least 5 characters long'),
  sheetName: z.string().trim().optional(),
});

export type UpdateAppSettingsInput = z.infer<typeof updateAppSettingsSchema>;
export type TestSheetsConnectionInput = z.infer<
  typeof testSheetsConnectionSchema
>;
