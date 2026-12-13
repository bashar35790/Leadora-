import { describe, expect, it } from 'vitest';
import { ContactType } from '@dokanmela/shared';
import {
  ContactExtractorService,
  MAX_CONTACT_EVIDENCE_LENGTH,
  isPlaceholderEmail,
  isValidEmail,
  normalizeEmail,
} from '../src/services/contact-extractor.service.js';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const SOURCE = 'https://rongdhonu.com/contact';

function extractor(): ContactExtractorService {
  return new ContactExtractorService();
}

describe('ContactExtractorService phone extraction', () => {
  it('normalizes mixed Bangladeshi phone representations to E.164', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: [
        '<p>Call +880 1712-345678 or 01712 345 678</p>',
        '<p>Office: (018) 1234-5678</p>',
        '<p>Mobile: 01912345678</p>',
        '<p>বাংলা: ০১৭১২৩৪৫৬৭৮</p>',
      ].join(''),
      now: NOW,
    });

    expect(result.phones.map(contact => contact.value)).toEqual([
      '+8801712345678',
      '+8801812345678',
      '+8801912345678',
    ]);
    expect(
      result.phones.every(contact => contact.type === ContactType.PHONE)
    ).toBe(true);
  });

  it('rejects invalid prefixes, short numbers, and overlong digit runs', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      text: [
        'Invalid prefix: 01234567890',
        'Short number: 0171234567',
        'Overlong run: 017123456789',
        'Not a phone: 2026-12-13',
      ].join('\n'),
      now: NOW,
    });

    expect(result.phones).toEqual([]);
  });

  it('extracts tel links even when the number is not visible text', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: '<a href="tel:+880-1712-345678">Call us</a>',
      now: NOW,
    });

    expect(result.phones).toHaveLength(1);
    expect(result.phones[0]?.value).toBe('+8801712345678');
    expect(result.phones[0]?.foundIn).toBe('TEL_LINK');
  });

  it('normalizes Bengali digits inside tel links', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: '<a href="tel:০১৭১২৩৪৫৬৭৮">কল করুন</a>',
      now: NOW,
    });

    expect(result.phones[0]?.value).toBe('+8801712345678');
  });

  it('ignores phone-like digits inside email addresses and URLs', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: [
        '<p>Contact shop01712345678@brand.com</p>',
        '<a href="https://brand.com/orders/01712345678">View order</a>',
      ].join(''),
      now: NOW,
    });

    expect(result.phones).toEqual([]);
    expect(result.emails.map(contact => contact.value)).toEqual([
      'shop01712345678@brand.com',
    ]);
  });

  it('extracts WhatsApp link numbers as both phone and WhatsApp channels', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: [
        '<a href="https://wa.me/8801812345678?text=Hello">WhatsApp</a>',
        '<a href="https://api.whatsapp.com/send?phone=%2B8801912345678">',
        'Chat</a>',
      ].join(''),
      now: NOW,
    });

    expect(result.phones.map(contact => contact.value).sort()).toEqual([
      '+8801812345678',
      '+8801912345678',
    ]);
    expect(result.whatsapp.map(contact => contact.value).sort()).toEqual([
      '+8801812345678',
      '+8801912345678',
    ]);
    expect(
      result.whatsapp.every(contact => contact.type === ContactType.WHATSAPP)
    ).toBe(true);
    expect(
      result.whatsapp.every(contact => contact.foundIn === 'WHATSAPP_LINK')
    ).toBe(true);
  });

  it('extracts the phone number from Google Places details', () => {
    const result = extractor().extract({
      sourceUrl: 'https://maps.google.com/?cid=123',
      places: {
        internationalPhoneNumber: '+880 19-1234-5678',
        nationalPhoneNumber: '01712345678',
        sourceUrl: 'https://maps.google.com/?cid=123',
      },
      now: NOW,
    });

    expect(result.phones).toHaveLength(2);
    expect(result.phones[0]?.foundIn).toBe('PLACES');
    expect(result.phones[0]?.sourceUrl).toBe(
      'https://maps.google.com/?cid=123'
    );
  });
});

describe('ContactExtractorService email extraction', () => {
  it('extracts and lowercases emails from text and meta tags', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: '<p>Email Hello@Brand.COM.BD or sales@brand.com</p>',
      metaContents: ['Questions? write to Support@Brand.com'],
      now: NOW,
    });

    expect(result.emails.map(contact => contact.value)).toEqual([
      'hello@brand.com.bd',
      'sales@brand.com',
      'support@brand.com',
    ]);
  });

  it('reads email addresses from mailto links', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: [
        '<a href="mailto:Info@Brand.com?subject=Hello">Email</a>',
        '<a href="mailto:one@brand.com,two@brand.com">Team</a>',
      ].join(''),
      now: NOW,
    });

    expect(result.emails.map(contact => contact.value)).toEqual([
      'info@brand.com',
      'one@brand.com',
      'two@brand.com',
    ]);
    expect(
      result.emails.every(contact => contact.foundIn === 'MAILTO_LINK')
    ).toBe(true);
  });

  it('filters placeholder, template, and non-actionable emails', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      text: [
        'info@example.com',
        'yourname@gmail.com',
        'test@test.com',
        'noreply@brand.com',
        'info@site.com',
        'logo@2x.png',
        'real@brand.com.bd',
      ].join(' '),
      now: NOW,
    });

    expect(result.emails.map(contact => contact.value)).toEqual([
      'real@brand.com.bd',
    ]);
  });

  it('decodes HTML entities used to obfuscate email addresses', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: '<p>Write to info&#64;brand.com or &#43;8801712345678</p>',
      now: NOW,
    });

    expect(result.emails.map(contact => contact.value)).toEqual([
      'info@brand.com',
    ]);
    expect(result.phones[0]?.value).toBe('+8801712345678');
  });

  it('ignores emails hidden inside scripts and styles', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: [
        '<script>const email = "hidden@brand.com";</script>',
        '<style>.x{background:url("hidden@brand.com");}</style>',
        '<p>Visible: visible@brand.com</p>',
      ].join(''),
      now: NOW,
    });

    expect(result.emails.map(contact => contact.value)).toEqual([
      'visible@brand.com',
    ]);
  });
});

describe('ContactExtractorService email validation', () => {
  it('accepts RFC 5322 dot-atom addresses used by businesses', () => {
    expect(isValidEmail('a@b.co')).toBe(true);
    expect(isValidEmail('first.last+tag@sub.domain.com.bd')).toBe(true);
    expect(isValidEmail("o'brien@brand.com")).toBe(true);
  });

  it('rejects malformed or asset-like addresses', () => {
    expect(isValidEmail('foo@bar')).toBe(false);
    expect(isValidEmail('foo@@bar.com')).toBe(false);
    expect(isValidEmail('foo bar@x.com')).toBe(false);
    expect(isValidEmail('a@b..com')).toBe(false);
    expect(isValidEmail('a@-b.com')).toBe(false);
    expect(isValidEmail('a@b-.com')).toBe(false);
    expect(isValidEmail('.a@b.com')).toBe(false);
    expect(isValidEmail('a.@b.com')).toBe(false);
    expect(isValidEmail('a..b@c.com')).toBe(false);
    expect(isValidEmail('a@b.c')).toBe(false);
    expect(isValidEmail('logo@2x.png')).toBe(false);
    // Syntactically valid but a placeholder domain; normalizeEmail drops it.
    expect(isValidEmail('name@example.com')).toBe(true);
    expect(normalizeEmail('name@example.com')).toBeNull();
  });

  it('classifies placeholder and system mailboxes', () => {
    expect(isPlaceholderEmail('info@example.com')).toBe(true);
    expect(isPlaceholderEmail('noreply@brand.com')).toBe(true);
    expect(isPlaceholderEmail('yourname@brand.com')).toBe(true);
    expect(isPlaceholderEmail('hello@brand.com')).toBe(false);
    expect(normalizeEmail('  Info@Brand.COM  ')).toBe('info@brand.com');
    expect(normalizeEmail('noreply@brand.com')).toBeNull();
    expect(normalizeEmail('not-an-email')).toBeNull();
  });
});

describe('ContactExtractorService deduplication and attribution', () => {
  it('deduplicates a number seen in text, meta, and a tel link', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: '<p>Call 01712-345678</p><a href="tel:+8801712345678">Call</a>',
      metaContents: ['Phone: 01712345678'],
      now: NOW,
    });

    expect(result.phones).toHaveLength(1);
    expect(result.phones[0]?.value).toBe('+8801712345678');
    expect(result.phones[0]?.foundIn).toBe('PAGE_TEXT');
  });

  it('attaches the mandatory source URL and deterministic timestamp', () => {
    const result = extractor().extract({
      sourceUrl: 'https://Brand.com/contact',
      text: 'Call 01712345678 or email hello@brand.com',
      now: NOW,
    });

    expect(result.sourceUrl).toBe('https://brand.com/contact');
    expect(result.extractedAt).toBe(NOW);

    for (const contact of result.contacts) {
      expect(contact.sourceUrl).toBe('https://brand.com/contact');
      expect(contact.extractedAt).toBe(NOW);
    }
  });

  it('records capped evidence snippets around the match', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      text: `${'A'.repeat(200)} call 01712345678 or write to hello@brand.com ${'B'.repeat(
        200
      )}`,
      now: NOW,
    });

    expect(result.contacts).toHaveLength(2);

    for (const contact of result.contacts) {
      expect(contact.evidence).not.toBeNull();
      expect(contact.evidence!.length).toBeLessThanOrEqual(
        MAX_CONTACT_EVIDENCE_LENGTH
      );
    }

    expect(result.phones[0]?.evidence).toContain('01712345678');
    expect(result.emails[0]?.evidence).toContain('hello@brand.com');
  });

  it('groups contacts by type in the result', () => {
    const result = extractor().extract({
      sourceUrl: SOURCE,
      html: [
        '<p>Call 01712345678 or email hello@brand.com</p>',
        '<a href="https://wa.me/8801812345678">WhatsApp</a>',
      ].join(''),
      now: NOW,
    });

    expect(result.contacts).toHaveLength(4);
    expect(result.phones).toHaveLength(2);
    expect(result.emails).toHaveLength(1);
    expect(result.whatsapp).toHaveLength(1);
  });

  it('requires an absolute http(s) source URL', () => {
    expect(() => extractor().extract({ sourceUrl: '', text: 'x' })).toThrow(
      /source URL is required/i
    );
    expect(() =>
      extractor().extract({ sourceUrl: 'not a url', text: 'x' })
    ).toThrow(/valid absolute URL/i);
    expect(() =>
      extractor().extract({ sourceUrl: 'ftp://brand.com/', text: 'x' })
    ).toThrow(/must use http\(s\)/i);
  });
});
