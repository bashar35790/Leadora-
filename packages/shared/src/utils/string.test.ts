import { describe, it, expect } from 'vitest';
import {
  normalizeBusinessName,
  levenshteinDistance,
  calculateStringSimilarity,
} from './string.js';

describe('Unicode NFC Bangla String Normalizer', () => {
  describe('normalizeBusinessName', () => {
    it('should normalize English business names and strip punctuation', () => {
      expect(normalizeBusinessName('Aarong (Bashundhara City Branch)!')).toBe(
        'aarong bashundhara city branch'
      );
      expect(normalizeBusinessName('  Yellow   Bangladesh (Pvt.) Ltd.  ')).toBe(
        'yellow bangladesh pvt ltd'
      );
      expect(
        normalizeBusinessName('Dorjibari: Tailor & Fabrics — 100% Cotton')
      ).toBe('dorjibari tailor fabrics 100 cotton');
    });

    it('should normalize Bengali business names preserving vowels, diacritics, and nuktas', () => {
      expect(normalizeBusinessName('আড়ং - বসুন্ধরা সিটি শাখা।')).toBe(
        'আড়ং বসুন্ধরা সিটি শাখা'
      );
      expect(normalizeBusinessName('স্বপ্ন সুপার শপ (ধানমন্ডি শাখা) ৳১০০')).toBe(
        'স্বপ্ন সুপার শপ ধানমন্ডি শাখা 100'
      );
      expect(normalizeBusinessName('মায়া শাড়ি হাউস — ঢাকা')).toBe(
        'মায়া শাড়ি হাউস ঢাকা'
      );
    });

    it('should correctly handle Unicode NFC normalization for decomposed characters', () => {
      // Decomposed Bangla character with separate base and nukta
      const decomposed = 'আড\u09BC' + 'ং'; // ড + nukta = ড়
      const normalized = normalizeBusinessName(decomposed);
      expect(normalized).toBe('আড়ং');
    });

    it('should strip special symbols, emojis, and currency markers', () => {
      expect(normalizeBusinessName('👗 ফ্যাশন ওয়ার্ল্ড ৳500 / $10 #trending')).toBe(
        'ফ্যাশন ওয়ার্ল্ড 500 10 trending'
      );
    });

    it('should handle edge cases, empty strings, and null inputs', () => {
      expect(normalizeBusinessName(null)).toBe('');
      expect(normalizeBusinessName(undefined)).toBe('');
      expect(normalizeBusinessName('')).toBe('');
      expect(normalizeBusinessName('   ')).toBe('');
      expect(normalizeBusinessName('---!@#$%^&*()_+=-')).toBe('');
    });
  });

  describe('levenshteinDistance & calculateStringSimilarity', () => {
    it('should calculate distance and similarity for English words', () => {
      expect(levenshteinDistance('aarong', 'aarong')).toBe(0);
      expect(calculateStringSimilarity('Aarong', 'aarong!')).toBe(1.0);

      const sim = calculateStringSimilarity('Aarong Dhaka', 'Aarong Dkaha');
      expect(sim).toBeGreaterThan(0.8);
    });

    it('should calculate distance and similarity for Bengali words', () => {
      expect(levenshteinDistance('আড়ং', 'আড়ং')).toBe(0);
      expect(calculateStringSimilarity('আড়ং', 'আড়ং।')).toBe(1.0);

      const sim = calculateStringSimilarity(
        'স্বপ্ন সুপার শপ',
        'স্বপ্ন সুপার শপ ধানমন্ডি'
      );
      expect(sim).toBeGreaterThan(0.5);
      expect(sim).toBeLessThan(1.0);
    });

    it('should return 0.0 for completely different strings', () => {
      expect(calculateStringSimilarity('Aarong', 'Cats Eye')).toBeLessThan(0.4);
      expect(calculateStringSimilarity('', 'Something')).toBe(0.0);
      expect(calculateStringSimilarity(null, undefined)).toBe(0.0);
    });
  });
});
