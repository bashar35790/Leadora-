import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import { ContactType, VerificationStatus } from '@dokanmela/db';
import {
  ContactVerificationService,
  DEFAULT_CONTACT_VERIFICATION_STATUS,
  normalizeContactSourceUrl,
  normalizeContactValue,
} from '../src/services/contact-verification.service.js';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const SOURCE = 'https://brand.com/contact';

interface UpsertArgs {
  where: {
    leadId_type_value: {
      leadId: string;
      type: string;
      value: string;
    };
  };
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}

interface UpdateArgs {
  where: { leadId_type_value: { leadId: string; type: string; value: string } };
  data: Record<string, unknown>;
}

function createMockClient() {
  const leadContact = {
    upsert: vi.fn(async (args: UpsertArgs) => ({
      id: 'contact-1',
      ...args.create,
    })),
    update: vi.fn(async (args: UpdateArgs) => ({
      id: 'contact-1',
      ...args.data,
    })),
    findMany: vi.fn(async () => []),
  };

  return {
    client: { leadContact } as unknown as PrismaClient,
    leadContact,
  };
}

function recordedArgs(leadContact: {
  upsert: { mock: { calls: unknown[][] } };
}): UpsertArgs {
  return leadContact.upsert.mock.calls[0][0] as UpsertArgs;
}

describe('ContactVerificationService contact creation', () => {
  it('normalizes a phone contact and records attribution', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    const contact = await service.recordContact({
      leadId: 'lead-1',
      type: ContactType.PHONE,
      value: '01712-345678',
      sourceUrl: 'https://Brand.com/contact',
      extractedAt: NOW,
    });

    expect(contact.value).toBe('+8801712345678');
    expect(leadContact.upsert).toHaveBeenCalledTimes(1);

    const args = recordedArgs(leadContact);
    expect(args.where).toEqual({
      leadId_type_value: {
        leadId: 'lead-1',
        type: 'PHONE',
        value: '+8801712345678',
      },
    });
    expect(args.create).toEqual({
      leadId: 'lead-1',
      type: 'PHONE',
      value: '+8801712345678',
      sourceUrl: 'https://brand.com/contact',
      extractedAt: NOW,
      verificationStatus: 'UNVERIFIED',
    });
    // A re-extraction refreshes provenance without touching verification.
    expect(args.update).toEqual({
      sourceUrl: 'https://brand.com/contact',
      extractedAt: NOW,
    });
  });

  it('normalizes WhatsApp numbers to E.164', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await service.recordContact({
      leadId: 'lead-1',
      type: ContactType.WHATSAPP,
      value: '880 1812 345678',
      sourceUrl: SOURCE,
      extractedAt: NOW,
    });

    const args = recordedArgs(leadContact);
    expect(args.create.value).toBe('+8801812345678');
    expect(args.create.type).toBe('WHATSAPP');
  });

  it('lowercases and validates email contacts', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await service.recordContact({
      leadId: 'lead-1',
      type: ContactType.EMAIL,
      value: '  Info@Brand.COM  ',
      sourceUrl: SOURCE,
      extractedAt: NOW,
    });

    expect(recordedArgs(leadContact).create.value).toBe('info@brand.com');
  });

  it('stores normalized contact-page URLs', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await service.recordContact({
      leadId: 'lead-1',
      type: ContactType.CONTACT_PAGE,
      value: 'HTTPS://Brand.com/contact-us',
      sourceUrl: SOURCE,
      extractedAt: NOW,
    });

    expect(recordedArgs(leadContact).create.value).toBe(
      'https://brand.com/contact-us'
    );
  });

  it('rejects malformed contact values before calling Prisma', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await expect(
      service.recordContact({
        leadId: 'lead-1',
        type: ContactType.PHONE,
        value: '01234567890',
        sourceUrl: SOURCE,
      })
    ).rejects.toThrow(/valid Bangladeshi phone number/i);

    await expect(
      service.recordContact({
        leadId: 'lead-1',
        type: ContactType.EMAIL,
        value: 'noreply@brand.com',
        sourceUrl: SOURCE,
      })
    ).rejects.toThrow(/valid, actionable email/i);

    await expect(
      service.recordContact({
        leadId: 'lead-1',
        type: ContactType.CONTACT_PAGE,
        value: 'ftp://brand.com/contact',
        sourceUrl: SOURCE,
      })
    ).rejects.toThrow(/must use http\(s\)/i);

    expect(leadContact.upsert).not.toHaveBeenCalled();
  });
});

describe('ContactVerificationService mandatory attribution', () => {
  it('refuses to create a contact without a source URL', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await expect(
      service.recordContact({
        leadId: 'lead-1',
        type: ContactType.PHONE,
        value: '01712345678',
        sourceUrl: '',
      })
    ).rejects.toThrow(/public source URL is required/i);

    expect(leadContact.upsert).not.toHaveBeenCalled();
  });

  it('rejects blank, relative, and non-http source URLs', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    for (const sourceUrl of ['   ', '/contact', 'ftp://brand.com/contact']) {
      await expect(
        service.recordContact({
          leadId: 'lead-1',
          type: ContactType.EMAIL,
          value: 'info@brand.com',
          sourceUrl,
        })
      ).rejects.toThrow(/source URL/i);
    }

    expect(leadContact.upsert).not.toHaveBeenCalled();
  });

  it('requires a lead ID', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await expect(
      service.recordContact({
        leadId: '   ',
        type: ContactType.PHONE,
        value: '01712345678',
        sourceUrl: SOURCE,
      })
    ).rejects.toThrow(/lead ID is required/i);

    expect(leadContact.upsert).not.toHaveBeenCalled();
  });

  it('rejects unsupported contact types', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await expect(
      service.recordContact({
        leadId: 'lead-1',
        type: 'FAX' as ContactType,
        value: '+8801712345678',
        sourceUrl: SOURCE,
      })
    ).rejects.toThrow(/unsupported contact type/i);

    expect(leadContact.upsert).not.toHaveBeenCalled();
  });

  it('always persists a source URL and extraction timestamp', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await service.recordContacts([
      {
        leadId: 'lead-1',
        type: ContactType.PHONE,
        value: '01712345678',
        sourceUrl: SOURCE,
      },
      {
        leadId: 'lead-1',
        type: ContactType.EMAIL,
        value: 'info@brand.com',
        sourceUrl: 'https://brand.com/about',
        extractedAt: NOW,
      },
    ]);

    for (const call of leadContact.upsert.mock.calls) {
      const args = call[0] as UpsertArgs;
      expect(args.create.sourceUrl).toMatch(/^https:\/\//);
      expect(args.create.extractedAt).toBeInstanceOf(Date);
    }
  });
});

describe('ContactVerificationService timestamps and status', () => {
  it('defaults extractedAt to now and preserves explicit timestamps', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);
    const before = Date.now();

    await service.recordContact({
      leadId: 'lead-1',
      type: ContactType.PHONE,
      value: '01712345678',
      sourceUrl: SOURCE,
    });
    await service.recordContact({
      leadId: 'lead-1',
      type: ContactType.PHONE,
      value: '01812345678',
      sourceUrl: SOURCE,
      extractedAt: NOW,
    });

    const first = recordedArgs(leadContact);
    const second = leadContact.upsert.mock.calls[1][0] as UpsertArgs;
    expect(first.create.extractedAt).toBeInstanceOf(Date);
    expect((first.create.extractedAt as Date).getTime()).toBeGreaterThanOrEqual(
      before
    );
    expect(second.create.extractedAt).toBe(NOW);
  });

  it('rejects an invalid extraction timestamp', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await expect(
      service.recordContact({
        leadId: 'lead-1',
        type: ContactType.PHONE,
        value: '01712345678',
        sourceUrl: SOURCE,
        extractedAt: new Date(Number.NaN),
      })
    ).rejects.toThrow(/timestamp must be a valid Date/i);

    expect(leadContact.upsert).not.toHaveBeenCalled();
  });

  it('defaults verification status and applies explicit statuses', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await service.recordContact({
      leadId: 'lead-1',
      type: ContactType.EMAIL,
      value: 'info@brand.com',
      sourceUrl: SOURCE,
      verificationStatus: VerificationStatus.VERIFIED,
    });

    const args = recordedArgs(leadContact);
    expect(args.create.verificationStatus).toBe(VerificationStatus.VERIFIED);
    expect(args.update.verificationStatus).toBe(VerificationStatus.VERIFIED);
    expect(DEFAULT_CONTACT_VERIFICATION_STATUS).toBe(
      VerificationStatus.UNVERIFIED
    );
  });

  it('rejects an unsupported verification status', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await expect(
      service.recordContact({
        leadId: 'lead-1',
        type: ContactType.EMAIL,
        value: 'info@brand.com',
        sourceUrl: SOURCE,
        verificationStatus: 'MAYBE' as VerificationStatus,
      })
    ).rejects.toThrow(/unsupported verification status/i);

    expect(leadContact.upsert).not.toHaveBeenCalled();
  });
});

describe('ContactVerificationService batch and lookups', () => {
  it('deduplicates equivalent contacts within a batch', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    const contacts = await service.recordContacts([
      {
        leadId: 'lead-1',
        type: ContactType.PHONE,
        value: '01712-345678',
        sourceUrl: SOURCE,
      },
      {
        leadId: 'lead-1',
        type: ContactType.PHONE,
        value: '+880 1712 345678',
        sourceUrl: 'https://brand.com/about',
      },
      {
        leadId: 'lead-1',
        type: ContactType.WHATSAPP,
        value: '01712345678',
        sourceUrl: SOURCE,
      },
    ]);

    expect(contacts).toHaveLength(2);
    expect(leadContact.upsert).toHaveBeenCalledTimes(2);
    expect(recordedArgs(leadContact).create.sourceUrl).toBe(SOURCE);
  });

  it('updates verification status through the unique key', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await service.setVerificationStatus({
      leadId: 'lead-1',
      type: ContactType.PHONE,
      value: '01712345678',
      verificationStatus: VerificationStatus.VERIFIED,
    });

    expect(leadContact.update).toHaveBeenCalledWith({
      where: {
        leadId_type_value: {
          leadId: 'lead-1',
          type: 'PHONE',
          value: '+8801712345678',
        },
      },
      data: { verificationStatus: VerificationStatus.VERIFIED },
    });

    await expect(
      service.setVerificationStatus({
        leadId: 'lead-1',
        type: ContactType.PHONE,
        value: '01712345678',
        verificationStatus: 'MAYBE' as VerificationStatus,
      })
    ).rejects.toThrow(/unsupported verification status/i);
    expect(leadContact.update).toHaveBeenCalledTimes(1);
  });

  it('lists contacts for a lead in a stable order', async () => {
    const { client, leadContact } = createMockClient();
    const service = new ContactVerificationService(client);

    await service.getContactsForLead(' lead-1 ');

    expect(leadContact.findMany).toHaveBeenCalledWith({
      where: { leadId: 'lead-1' },
      orderBy: [{ type: 'asc' }, { extractedAt: 'asc' }],
    });

    await expect(service.getContactsForLead('')).rejects.toThrow(
      /lead ID is required/i
    );
  });
});

describe('contact attribution helpers', () => {
  it('normalizes values per contact type', () => {
    expect(normalizeContactValue(ContactType.PHONE, '01712-345678')).toBe(
      '+8801712345678'
    );
    expect(normalizeContactValue(ContactType.EMAIL, ' Info@Brand.com ')).toBe(
      'info@brand.com'
    );
    expect(
      normalizeContactValue(
        ContactType.CONTACT_PAGE,
        'https://brand.com/contact'
      )
    ).toBe('https://brand.com/contact');
  });

  it('rejects missing or non-public source URLs', () => {
    expect(() => normalizeContactSourceUrl('')).toThrow(
      /public source URL is required/i
    );
    expect(() => normalizeContactSourceUrl('brand.com')).toThrow(
      /valid absolute URL/i
    );
    expect(() => normalizeContactSourceUrl('javascript:alert(1)')).toThrow(
      /must use http\(s\)/i
    );
    expect(normalizeContactSourceUrl('https://Brand.com/Contact')).toBe(
      'https://brand.com/Contact'
    );
  });
});
