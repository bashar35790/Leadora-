import { z } from 'zod';
import {
  LeadStatus,
  QualificationStatus,
  WebsiteStatus,
} from '../types/enums.js';

export const leadQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  city: z.string().trim().optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  status: z.nativeEnum(LeadStatus).optional(),
  qualificationStatus: z.nativeEnum(QualificationStatus).optional(),
  websiteStatus: z.nativeEnum(WebsiteStatus).optional(),
  includeUnknown: z.coerce.boolean().default(false),
  sortBy: z
    .enum(['totalScore', 'createdAt', 'businessName', 'status'])
    .default('totalScore'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const updateLeadStatusSchema = z.object({
  status: z.nativeEnum(LeadStatus, {
    required_error: 'Lead status is required',
    invalid_type_error: 'Invalid lead status',
  }),
});

export const bulkUpdateLeadStatusSchema = z.object({
  leadIds: z
    .array(z.string().uuid('Each lead ID must be a valid UUID'))
    .min(1, 'At least one lead ID must be provided')
    .max(500, 'Cannot update more than 500 leads at once'),
  status: z.nativeEnum(LeadStatus, {
    required_error: 'Lead status is required',
    invalid_type_error: 'Invalid lead status',
  }),
});

export const bulkDeleteLeadsSchema = z.object({
  leadIds: z
    .array(z.string().uuid('Each lead ID must be a valid UUID'))
    .min(1, 'At least one lead ID must be provided')
    .max(500, 'Cannot delete more than 500 leads at once')
    .optional(),
});

export const createLeadNoteSchema = z.object({
  text: z
    .string({ required_error: 'Note text is required' })
    .trim()
    .min(1, 'Note text cannot be empty')
    .max(2000, 'Note text cannot exceed 2000 characters'),
});

export const sheetsExportRequestSchema = z.object({
  leadIds: z
    .array(z.string().uuid('Each lead ID must be a valid UUID'))
    .min(1, 'At least one lead ID is required for Google Sheets export')
    .max(500, 'Cannot export more than 500 leads per batch')
    .optional(),
  spreadsheetId: z
    .string()
    .trim()
    .min(5, 'Spreadsheet ID must be at least 5 characters long')
    .optional(),
  sheetName: z.string().trim().min(1).max(100).optional(),
  skipDuplicates: z.boolean().default(true),
  search: z.string().trim().optional(),
  category: z.string().trim().optional(),
  city: z.string().trim().optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  status: z.nativeEnum(LeadStatus).optional(),
  websiteStatus: z.nativeEnum(WebsiteStatus).optional(),
  qualificationStatus: z.nativeEnum(QualificationStatus).optional(),
  includeUnknown: z.boolean().default(false),
});

export type LeadQueryInput = z.infer<typeof leadQuerySchema>;
export type UpdateLeadStatusInput = z.infer<typeof updateLeadStatusSchema>;
export type BulkUpdateLeadStatusInput = z.infer<
  typeof bulkUpdateLeadStatusSchema
>;
export type BulkDeleteLeadsInput = z.infer<typeof bulkDeleteLeadsSchema>;
export type CreateLeadNoteInput = z.infer<typeof createLeadNoteSchema>;
export type SheetsExportRequestInput = z.infer<
  typeof sheetsExportRequestSchema
>;
