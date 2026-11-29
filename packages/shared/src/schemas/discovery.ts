import { z } from 'zod';
import { JobStatus, JobStage } from '../types/enums.js';

export const createSearchJobSchema = z.object({
  category: z
    .string({ required_error: 'Category is required' })
    .trim()
    .min(2, 'Category must be at least 2 characters long')
    .max(100, 'Category cannot exceed 100 characters'),
  location: z
    .string({ required_error: 'Location is required' })
    .trim()
    .min(2, 'Location must be at least 2 characters long')
    .max(100, 'Location cannot exceed 100 characters'),
  keywords: z.array(z.string().trim()).default([]),
  leadLimit: z.coerce
    .number()
    .int('Lead limit must be an integer')
    .min(5, 'Minimum 5 leads')
    .max(200, 'Maximum 200 leads per job')
    .default(50),
  requireFacebook: z.boolean().default(true),
  requirePhone: z.boolean().default(false),
  noWebsiteOnly: z.boolean().default(true),
  includeUnknownWebsite: z.boolean().default(false),
});

export const searchJobQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.nativeEnum(JobStatus).optional(),
  stage: z.nativeEnum(JobStage).optional(),
});

export type CreateSearchJobInput = z.infer<typeof createSearchJobSchema>;
export type SearchJobQueryInput = z.infer<typeof searchJobQuerySchema>;
