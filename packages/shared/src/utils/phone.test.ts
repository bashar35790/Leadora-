import { describe, it, expect } from 'vitest';
import {
  normalizeBdPhone,
  isValidBdPhone,
  convertBengaliDigitsToAscii,
} from './phone.js';

describe('Phone Normalization Utility', () => {
  describe('convertBengaliDigitsToAscii', () => {
    it('should convert all Bengali numerals to ASCII numerals', () => {
      expect(convertBengaliDigitsToAscii('০১২৩৪৫৬৭৮৯')).toBe('0123456789');
    });

    it('should leave ASCII characters intact', () => {
      expect(convertBengaliDigitsToAscii('+880-1712')).toBe('+880-1712');
    });

    it('should handle mixed Bengali and ASCII inputs', () => {
      expect(convertBengaliDigitsToAscii('+880-১৭১২-৩৪৫৬৭৮')).toBe(
        '+880-1712-345678'
      );
    });
  });

  describe('normalizeBdPhone', () => {
    it('should normalize standard local 11-digit numbers to E.164', () => {
      expect(normalizeBdPhone('01712345678')).toBe('+8801712345678');
      expect(normalizeBdPhone('01812345678')).toBe('+8801812345678');
      expect(normalizeBdPhone('01912345678')).toBe('+8801912345678');
      expect(normalizeBdPhone('01612345678')).toBe('+8801612345678');
      expect(normalizeBdPhone('01512345678')).toBe('+8801512345678');
      expect(normalizeBdPhone('01412345678')).toBe('+8801412345678');
      expect(normalizeBdPhone('01312345678')).toBe('+8801312345678');
    });

    it('should normalize numbers with country code prefix (+880 or 880)', () => {
      expect(normalizeBdPhone('+8801712345678')).toBe('+8801712345678');
      expect(normalizeBdPhone('8801712345678')).toBe('+8801712345678');
    });

    it('should normalize numbers with spaces, hyphens, and parentheses', () => {
      expect(normalizeBdPhone('+880 1712-345678')).toBe('+8801712345678');
      expect(normalizeBdPhone('01712 345 678')).toBe('+8801712345678');
      expect(normalizeBdPhone('(017) 12345678')).toBe('+8801712345678');
      expect(normalizeBdPhone('+88-01712345678')).toBe('+8801712345678');
    });

    it('should normalize Bengali script phone numbers', () => {
      expect(normalizeBdPhone('০১৭১২৩৪৫৬৭৮')).toBe('+8801712345678');
      expect(normalizeBdPhone('+৮৮০ ১৭১২-৩৪৫৬৭৮')).toBe('+8801712345678');
    });

    it('should return null for invalid phone numbers', () => {
      expect(normalizeBdPhone(null)).toBeNull();
      expect(normalizeBdPhone(undefined)).toBeNull();
      expect(normalizeBdPhone('')).toBeNull();
      expect(normalizeBdPhone('   ')).toBeNull();
      // Too short
      expect(normalizeBdPhone('017123456')).toBeNull();
      // Too long
      expect(normalizeBdPhone('017123456789')).toBeNull();
      // Invalid operator prefix (010, 011, 012)
      expect(normalizeBdPhone('01012345678')).toBeNull();
      expect(normalizeBdPhone('01112345678')).toBeNull();
      expect(normalizeBdPhone('01212345678')).toBeNull();
      // Non-BD country codes
      expect(normalizeBdPhone('+14155552671')).toBeNull();
      expect(normalizeBdPhone('+919876543210')).toBeNull();
      // Random characters
      expect(normalizeBdPhone('not-a-phone')).toBeNull();
    });
  });

  describe('isValidBdPhone', () => {
    it('should return true for valid Bangladeshi numbers', () => {
      expect(isValidBdPhone('01712345678')).toBe(true);
      expect(isValidBdPhone('+8801812345678')).toBe(true);
      expect(isValidBdPhone('০১৭১২৩৪৫৬৭৮')).toBe(true);
    });

    it('should return false for invalid numbers', () => {
      expect(isValidBdPhone('12345')).toBe(false);
      expect(isValidBdPhone('')).toBe(false);
      expect(isValidBdPhone(null)).toBe(false);
      expect(isValidBdPhone('01234567890')).toBe(false);
    });
  });
});
