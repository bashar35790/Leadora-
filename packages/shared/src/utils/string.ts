import { convertBengaliDigitsToAscii } from './phone.js';

/**
 * Normalizes a business name for deduplication and consistent indexing.
 *
 * Operations applied:
 * 1. Converts Bengali numeric glyphs (০-৯) to standard ASCII numerals (0-9)
 *    so numbers in store names match regardless of numeral script.
 * 2. Unicode NFC Normalization (composes base characters and diacritics/nuktas in Bangla).
 * 3. Lowercasing for Latin characters.
 * 4. Stripping of all Unicode Punctuation (\p{P}) and Symbols (\p{S}) such as
 *    parentheses, hyphens, Bengali danda (।), currency signs (৳, $), commas, etc.
 * 5. Preserves Letters (\p{L}), Marks/Vowel Signs (\p{M}), and Numbers (\p{N}).
 * 6. Collapses multiple whitespace sequences to a single space and trims edges.
 */
export function normalizeBusinessName(name: string | null | undefined): string {
  if (!name || typeof name !== 'string') {
    return '';
  }

  // 1. Convert Bengali numerals to ASCII digits
  const withAsciiDigits = convertBengaliDigitsToAscii(name);

  return (
    withAsciiDigits
      // 2. Unicode NFC normalization
      .normalize('NFC')
      // 3. Lowercase (affects Latin characters, safe for Bengali)
      .toLowerCase()
      // 4. Remove zero-width spaces / joiners if used purely as separators
      .replace(/[\u200B\uFEFF]/g, '')
      // 5. Strip Unicode punctuation (\p{P}) and symbols (\p{S})
      .replace(/[\p{P}\p{S}]/gu, ' ')
      // 6. Collapse all whitespace variants to a single standard space
      .replace(/\s+/g, ' ')
      // 7. Trim leading/trailing whitespace
      .trim()
  );
}

/**
 * Calculates Levenshtein Distance between two strings.
 */
export function levenshteinDistance(a: string, b: string): number {
  const an = a.length;
  const bn = b.length;
  if (an === 0) return bn;
  if (bn === 0) return an;

  const matrix: number[][] = [];

  for (let i = 0; i <= an; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= bn; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= an; i++) {
    for (let j = 1; j <= bn; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1, // deletion
        matrix[i][j - 1] + 1, // insertion
        matrix[i - 1][j - 1] + cost // substitution
      );
    }
  }

  return matrix[an][bn];
}

/**
 * Calculates normalized string similarity score between 0.0 (completely different) and 1.0 (identical).
 */
export function calculateStringSimilarity(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  const normA = normalizeBusinessName(a);
  const normB = normalizeBusinessName(b);

  if (normA === normB) {
    return normA.length > 0 ? 1.0 : 0.0;
  }

  if (normA.length === 0 || normB.length === 0) {
    return 0.0;
  }

  const distance = levenshteinDistance(normA, normB);
  const maxLength = Math.max(normA.length, normB.length);

  return Math.max(0, 1 - distance / maxLength);
}
