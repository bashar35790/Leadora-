import { BD_COUNTRY_CODE, BD_PHONE_REGEX } from '../constants/phone.js';

const BENGALI_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

/**
 * Converts Bengali numeric glyphs (০-৯) to standard ASCII numerals (0-9).
 */
export function convertBengaliDigitsToAscii(input: string): string {
  let result = input;
  for (let i = 0; i < 10; i++) {
    result = result.replace(new RegExp(BENGALI_DIGITS[i], 'g'), i.toString());
  }
  return result;
}

/**
 * Normalizes a Bangladeshi phone number into E.164 format (+8801XXXXXXXXX).
 *
 * Supported inputs:
 * - Local formats: 01712345678, 01812-345678, (019) 1234 5678
 * - Country code formats: +8801712345678, 8801712345678, +88-01712345678
 * - Bengali script numbers: ০১৭১২৩৪৫৬৭৮
 * - Mobile operators: 013, 014, 015, 016, 017, 018, 019
 *
 * Returns null if the phone number is invalid or cannot be safely verified.
 */
export function normalizeBdPhone(
  phone: string | null | undefined
): string | null {
  if (!phone || typeof phone !== 'string') {
    return null;
  }

  const trimmed = phone.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Convert Bengali numerals to ASCII numerals
  const converted = convertBengaliDigitsToAscii(trimmed);

  // Strip spaces, hyphens, parentheses, and dots, preserving digits and leading +
  const cleaned = converted.replace(/[\s\-\(\)\.]/g, '');

  const match = cleaned.match(BD_PHONE_REGEX);
  if (!match || !match[1]) {
    return null;
  }

  return `${BD_COUNTRY_CODE}${match[1]}`;
}

/**
 * Checks whether an input string is a valid Bangladeshi mobile number.
 */
export function isValidBdPhone(phone: string | null | undefined): boolean {
  return normalizeBdPhone(phone) !== null;
}
