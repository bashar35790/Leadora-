import { describe, expect, it } from 'vitest';
import { ContactType, VerificationStatus } from '@dokanmela/shared';
import {
  buildPrivacySafeQualificationInput,
  collectPublicMetadataText,
  computeQualificationEvidenceHash,
  evaluateQualificationPreFilter,
  isUnchangedQualificationEvidence,
  type QualificationLeadEvidenceRecord,
} from '../src/services/qualification-pre-filter.service.js';

describe('evaluateQualificationPreFilter', () => {
  it('accepts a lead with Facebook, no website, and a public phone', () => {
    expect(
      evaluateQualificationPreFilter({
        facebookUrl: 'https://facebook.com/rongdhonuboutique',
        websiteStatus: 'NO_WEBSITE_FOUND',
        hasPublicPhone: true,
      })
    ).toEqual({ eligible: true, reasons: [] });
  });

  it('accepts UNKNOWN website status and a publicPhone value without the flag', () => {
    expect(
      evaluateQualificationPreFilter({
        facebookUrl: 'https://facebook.com/shop',
        websiteStatus: 'UNKNOWN',
        publicPhone: '+8801712345678',
      })
    ).toEqual({ eligible: true, reasons: [] });
  });

  it('rejects a missing Facebook URL', () => {
    expect(
      evaluateQualificationPreFilter({
        facebookUrl: null,
        websiteStatus: 'NO_WEBSITE_FOUND',
        hasPublicPhone: true,
      })
    ).toEqual({
      eligible: false,
      reasons: ['MISSING_FACEBOOK_URL'],
    });
  });

  it('rejects leads that already have an independent website', () => {
    expect(
      evaluateQualificationPreFilter({
        facebookUrl: 'https://facebook.com/shop',
        websiteStatus: 'HAS_WEBSITE',
        hasPublicPhone: true,
      })
    ).toEqual({
      eligible: false,
      reasons: ['HAS_WEBSITE'],
    });
  });

  it('rejects leads without a public phone', () => {
    expect(
      evaluateQualificationPreFilter({
        facebookUrl: 'https://facebook.com/shop',
        websiteStatus: 'NO_WEBSITE_FOUND',
        hasPublicPhone: false,
      })
    ).toEqual({
      eligible: false,
      reasons: ['MISSING_PUBLIC_PHONE'],
    });
  });

  it('reports all failing conditions together', () => {
    expect(
      evaluateQualificationPreFilter({
        websiteStatus: 'HAS_WEBSITE',
      })
    ).toEqual({
      eligible: false,
      reasons: ['MISSING_FACEBOOK_URL', 'HAS_WEBSITE', 'MISSING_PUBLIC_PHONE'],
    });
  });
});

describe('buildPrivacySafeQualificationInput', () => {
  const leadRecord: QualificationLeadEvidenceRecord = {
    businessName: 'Rongdhonu Boutique',
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    city: 'Dhaka',
    facebookUrl: 'https://facebook.com/rongdhonuboutique',
    websiteUrl: null,
    normalizedPhone: null,
    contacts: [
      {
        type: ContactType.PHONE,
        value: '+8801712345678',
        verificationStatus: VerificationStatus.VERIFIED,
        sourceUrl: 'https://facebook.com/rongdhonuboutique',
      },
      {
        type: ContactType.PHONE,
        value: '+8801999999999',
        verificationStatus: VerificationStatus.INVALID,
        sourceUrl: 'https://facebook.com/rongdhonuboutique',
      },
      {
        type: ContactType.EMAIL,
        value: 'hello@rongdhonu.example',
        verificationStatus: VerificationStatus.UNVERIFIED,
        sourceUrl: 'https://rongdhonu.example',
      },
    ],
    sources: [
      {
        provider: 'FACEBOOK',
        sourceUrl: 'https://facebook.com/rongdhonuboutique',
        collectedAt: new Date('2026-12-13T10:00:00.000Z'),
        metadata: {
          businessName: 'Rongdhonu Boutique',
          category: 'Clothing',
          location: 'Dhanmondi, Dhaka',
          description: 'New panjabi collection now available.',
          nested: {
            publicText: 'Cash on delivery available inside Dhaka.',
            internalNotes: 'NESTED_SECRET_NOTE',
          },
          internalNotes: 'INTERNAL_SECRET_NOTE_DO_NOT_SEND',
          notes: 'private sales note',
          userId: 'user-secret-id',
          requestedBy: 'admin-secret-id',
          activity: ['logged in at secret time'],
          verificationStatus: 'VERIFIED',
          id: 'internal-row-id',
        },
      },
      {
        provider: 'OSM',
        sourceUrl: 'https://www.openstreetmap.org/node/101',
        collectedAt: new Date('2026-12-13T10:00:00.000Z'),
        metadata: {
          tags: {
            description: 'Boutique near Dhanmondi Lake.',
          },
          internalNotes: 'HIDDEN_OSM_SECRET',
          userId: 'leak-user-id',
        },
      },
    ],
  };

  it('includes only public business evidence in the payload', () => {
    const input = buildPrivacySafeQualificationInput(leadRecord, 'en');

    expect(input.businessName).toBe('Rongdhonu Boutique');
    expect(input.category).toBe('Clothing');
    expect(input.location).toBe('Dhanmondi, Dhaka');
    expect(input.city).toBe('Dhaka');
    expect(input.publicPhone).toBe('+8801712345678');
    expect(input.publicEmail).toBe('hello@rongdhonu.example');
    expect(input.outreachLanguage).toBe('en');
    expect(input.sourceUrls).toEqual([
      'https://facebook.com/rongdhonuboutique',
      'https://www.openstreetmap.org/node/101',
    ]);

    expect(input.publicSnippets).toHaveLength(2);
    expect(input.publicSnippets[0]).toMatchObject({
      source: 'FACEBOOK',
      sourceUrl: 'https://facebook.com/rongdhonuboutique',
    });
    expect(input.publicSnippets[0].text).toContain(
      'New panjabi collection now available.'
    );
    expect(input.publicSnippets[0].text).toContain(
      'Cash on delivery available inside Dhaka.'
    );
    expect(input.publicSnippets[1]).toMatchObject({
      source: 'OSM',
      sourceUrl: 'https://www.openstreetmap.org/node/101',
    });
    expect(input.publicSnippets[1].text).toContain(
      'Boutique near Dhanmondi Lake.'
    );

    const serialized = JSON.stringify(input);
    for (const secret of [
      'INTERNAL_SECRET_NOTE_DO_NOT_SEND',
      'NESTED_SECRET_NOTE',
      'HIDDEN_OSM_SECRET',
      'private sales note',
      'user-secret-id',
      'admin-secret-id',
      'leak-user-id',
      'logged in at secret time',
      'internal-row-id',
      '+8801999999999',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('excludes private metadata keys when collecting public text', () => {
    const texts = collectPublicMetadataText({
      description: 'Public description.',
      internalNotes: 'Private note.',
      notes: 'Another private note.',
      userId: 'user-1',
      websiteUri: 'https://example.com',
      empty: '   ',
    });

    expect(texts).toEqual(['Public description.']);
  });

  it('falls back to normalized phone when phone contacts are absent', () => {
    const input = buildPrivacySafeQualificationInput(
      {
        ...leadRecord,
        contacts: [],
        sources: [],
        normalizedPhone: '+8801812345678',
      },
      'bn'
    );

    expect(input.publicPhone).toBe('+8801812345678');
    expect(input.publicEmail).toBeNull();
    expect(input.publicSnippets).toEqual([]);
  });
});

describe('qualification evidence hashing', () => {
  const baseInput = buildPrivacySafeQualificationInput(
    {
      businessName: 'Rongdhonu Boutique',
      category: 'Clothing',
      location: 'Dhanmondi, Dhaka',
      city: 'Dhaka',
      facebookUrl: 'https://facebook.com/rongdhonuboutique',
      normalizedPhone: '+8801712345678',
      contacts: [],
      sources: [
        {
          provider: 'FACEBOOK',
          sourceUrl: 'https://facebook.com/rongdhonuboutique',
          collectedAt: new Date(),
          metadata: { description: 'New panjabi collection.' },
        },
      ],
    },
    'en'
  );

  it('produces a stable 64-character SHA-256 hash', () => {
    const hash = computeQualificationEvidenceHash(baseInput);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(computeQualificationEvidenceHash(baseInput)).toBe(hash);
  });

  it('ignores incidental whitespace and URL ordering', () => {
    const reordered = {
      ...baseInput,
      businessName: `  ${baseInput.businessName}  `,
      sourceUrls: [...baseInput.sourceUrls].reverse(),
    };

    expect(computeQualificationEvidenceHash(reordered)).toBe(
      computeQualificationEvidenceHash(baseInput)
    );
  });

  it('changes when public evidence changes', () => {
    const changed = {
      ...baseInput,
      publicSnippets: baseInput.publicSnippets.map(snippet => ({
        ...snippet,
        text: `${snippet.text} Now accepting Eid pre-orders.`,
      })),
    };

    expect(computeQualificationEvidenceHash(changed)).not.toBe(
      computeQualificationEvidenceHash(baseInput)
    );
  });

  it('does not change when only the outreach language changes', () => {
    expect(
      computeQualificationEvidenceHash({ ...baseInput, outreachLanguage: 'bn' })
    ).toBe(computeQualificationEvidenceHash(baseInput));
  });

  it('detects unchanged evidence and respects force and language', () => {
    const hash = computeQualificationEvidenceHash(baseInput);
    const existing = { evidenceHash: hash, outreachLanguage: 'en' };

    expect(isUnchangedQualificationEvidence(existing, hash, 'en')).toBe(true);
    expect(isUnchangedQualificationEvidence(existing, hash, 'bn')).toBe(false);
    expect(isUnchangedQualificationEvidence(existing, hash, 'en', true)).toBe(
      false
    );
    expect(
      isUnchangedQualificationEvidence(
        { evidenceHash: 'stale', outreachLanguage: 'en' },
        hash,
        'en'
      )
    ).toBe(false);
    expect(isUnchangedQualificationEvidence(null, hash, 'en')).toBe(false);
  });
});
