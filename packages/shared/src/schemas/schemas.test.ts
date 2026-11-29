import { describe, it, expect } from 'vitest';
import { Role, LeadStatus } from '../types/enums.js';
import { loginSchema, createUserSchema } from './auth.js';
import { createSearchJobSchema, searchJobQuerySchema } from './discovery.js';
import {
  leadQuerySchema,
  updateLeadStatusSchema,
  bulkUpdateLeadStatusSchema,
  createLeadNoteSchema,
} from './leads.js';
import {
  updateAppSettingsSchema,
  testSheetsConnectionSchema,
} from './settings.js';

describe('Shared Zod Schemas', () => {
  describe('Auth Schemas', () => {
    it('should validate valid login credentials', () => {
      const result = loginSchema.safeParse({
        email: 'admin@dokanmela.local',
        password: 'password123',
      });
      expect(result.success).toBe(true);
    });

    it('should reject invalid emails in login', () => {
      const result = loginSchema.safeParse({
        email: 'not-an-email',
        password: 'password123',
      });
      expect(result.success).toBe(false);
    });

    it('should validate and set default role in createUserSchema', () => {
      const result = createUserSchema.safeParse({
        name: 'Sales Member',
        email: 'sales@dokanmela.local',
        password: 'securepassword123',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.role).toBe(Role.MEMBER);
      }
    });
  });

  describe('Discovery Schemas', () => {
    it('should validate search job creation with defaults', () => {
      const result = createSearchJobSchema.safeParse({
        category: 'Clothing',
        location: 'Dhaka',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.leadLimit).toBe(50);
        expect(result.data.requireFacebook).toBe(true);
        expect(result.data.noWebsiteOnly).toBe(true);
        expect(result.data.includeUnknownWebsite).toBe(false);
      }
    });

    it('should reject invalid lead limits', () => {
      const tooLow = createSearchJobSchema.safeParse({
        category: 'Clothing',
        location: 'Dhaka',
        leadLimit: 2,
      });
      expect(tooLow.success).toBe(false);

      const tooHigh = createSearchJobSchema.safeParse({
        category: 'Clothing',
        location: 'Dhaka',
        leadLimit: 500,
      });
      expect(tooHigh.success).toBe(false);
    });

    it('should parse coerced pagination params in searchJobQuerySchema', () => {
      const result = searchJobQuerySchema.safeParse({
        page: '2',
        limit: '15',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(2);
        expect(result.data.limit).toBe(15);
      }
    });
  });

  describe('Lead Schemas', () => {
    it('should validate leadQuerySchema with defaults and coercion', () => {
      const result = leadQuerySchema.safeParse({
        page: '1',
        limit: '20',
        minScore: '75',
        includeUnknown: 'true',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.page).toBe(1);
        expect(result.data.limit).toBe(20);
        expect(result.data.minScore).toBe(75);
        expect(result.data.includeUnknown).toBe(true);
        expect(result.data.sortBy).toBe('totalScore');
        expect(result.data.sortOrder).toBe('desc');
      }
    });

    it('should validate single status update', () => {
      const result = updateLeadStatusSchema.safeParse({
        status: LeadStatus.CONTACTED,
      });
      expect(result.success).toBe(true);
    });

    it('should validate bulk status update with valid UUIDs', () => {
      const validUuid = '123e4567-e89b-12d3-a456-426614174000';
      const result = bulkUpdateLeadStatusSchema.safeParse({
        leadIds: [validUuid],
        status: LeadStatus.INTERESTED,
      });
      expect(result.success).toBe(true);

      const invalid = bulkUpdateLeadStatusSchema.safeParse({
        leadIds: ['not-a-uuid'],
        status: LeadStatus.INTERESTED,
      });
      expect(invalid.success).toBe(false);
    });

    it('should validate lead note creation', () => {
      const valid = createLeadNoteSchema.safeParse({
        text: 'Followed up with owner on WhatsApp.',
      });
      expect(valid.success).toBe(true);

      const empty = createLeadNoteSchema.safeParse({
        text: '   ',
      });
      expect(empty.success).toBe(false);
    });
  });

  describe('Settings Schemas', () => {
    it('should validate app settings update', () => {
      const result = updateAppSettingsSchema.safeParse({
        outreachLanguage: 'bn',
        sheetsSpreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
      });
      expect(result.success).toBe(true);
    });

    it('should reject invalid outreach language', () => {
      const result = updateAppSettingsSchema.safeParse({
        outreachLanguage: 'es',
      });
      expect(result.success).toBe(false);
    });

    it('should validate testSheetsConnectionSchema', () => {
      const result = testSheetsConnectionSchema.safeParse({
        spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
        sheetName: 'Leads',
      });
      expect(result.success).toBe(true);
    });
  });
});
