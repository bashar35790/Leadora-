import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import { ContactType, VerificationStatus } from '@dokanmela/shared';
import {
  ContactExtractorService,
  ContactVerificationService,
} from '../src/index.js';

const NOW = new Date('2026-12-13T08:00:00.000Z');
const PAGE_URL = 'https://banglaboutique.example.com/contact';

function createMockContactClient() {
  const upsert = vi.fn(
    async (args: {
      create: {
        leadId: string;
        type: ContactType;
        value: string;
        sourceUrl: string;
        extractedAt: Date;
        verificationStatus: VerificationStatus;
      };
    }) => ({
      id: `contact-${args.create.type}-${args.create.value}`,
      ...args.create,
    })
  );

  return {
    client: {
      leadContact: {
        upsert,
        findMany: vi.fn(),
        update: vi.fn(),
      },
    } as unknown as PrismaClient,
    upsert,
  };
}

describe('Contact extraction matrix (Task 5.8)', () => {
  it('extracts and normalizes all Bangladeshi mobile operator prefixes to E.164', () => {
    const extractor = new ContactExtractorService();
    const result = extractor.extract({
      sourceUrl: PAGE_URL,
      text: [
        'Grameenphone: +880 1711-000001 and 01311 000 002',
        'Banglalink: 8801911000003 and (014) 1100-0004',
        'Robi / Airtel: 01811-000005 and +8801611000006',
        'Teletalk (Bengali digits): ০১৫১১-০০০০০৭ and +৮৮০ ১৭১২-৩৪৫৬৯৯',
      ].join('\n'),
      now: NOW,
    });

    expect(result.phones.map(item => item.value)).toEqual([
      '+8801711000001',
      '+8801311000002',
      '+8801911000003',
      '+8801411000004',
      '+8801811000005',
      '+8801611000006',
      '+8801511000007',
      '+8801712345699',
    ]);
  });

  it('ignores script and style blocks while preserving visible HTML and tel/mailto links', () => {
    const extractor = new ContactExtractorService();
    const result = extractor.extract({
      sourceUrl: PAGE_URL,
      html: `
        <html>
          <head>
            <style>.box { content: "01799999999"; }</style>
            <script>const trackingPhone = "+8801899999999"; const dev = "dev@brand.com";</script>
          </head>
          <body>
            <p>Hotline: <a href="tel:01712345678">Call Now</a></p>
            <p>Order Desk: <a href="mailto:Orders@BanglaShop.COM">Email</a></p>
            <img src="logo@2x.png" alt="Logo" />
            <p>Demo sample: john.doe@example.com / noreply@banglashop.com</p>
          </body>
        </html>
      `,
      now: NOW,
    });

    expect(result.phones.map(item => item.value)).toEqual(['+8801712345678']);
    expect(result.emails.map(item => item.value)).toEqual([
      'orders@banglashop.com',
    ]);
  });

  it('deduplicates identical phones appearing across text, tel links, and Google Places', () => {
    const extractor = new ContactExtractorService();
    const result = extractor.extract({
      sourceUrl: PAGE_URL,
      html: '<p>Call 01712-345678</p><a href="tel:+8801712345678">Call</a>',
      metaContents: ['Reach us at +880 1712 345 678'],
      places: {
        internationalPhoneNumber: '+880 1712-345678',
        nationalPhoneNumber: '01712-345678',
        sourceUrl: 'https://maps.google.com/?cid=999',
      },
      now: NOW,
    });

    expect(result.phones).toHaveLength(1);
    expect(result.phones[0]?.value).toBe('+8801712345678');
    expect(result.phones[0]?.extractedAt).toEqual(NOW);
  });

  it('persists extracted contacts through ContactVerificationService with mandatory source attribution', async () => {
    const extractor = new ContactExtractorService();
    const extracted = extractor.extract({
      sourceUrl: PAGE_URL,
      html: [
        '<p>Sales: 01812-345678, Email: Sales@DhakaCraft.COM</p>',
        '<a href="https://wa.me/8801812345678">WhatsApp Order</a>',
      ].join(''),
      now: NOW,
    });

    const { client, upsert } = createMockContactClient();
    const verifier = new ContactVerificationService(client);

    const saved = await verifier.recordContacts(
      extracted.contacts.map(contact => ({
        leadId: 'lead-bd-101',
        type: contact.type,
        value: contact.value,
        sourceUrl: contact.sourceUrl,
        extractedAt: contact.extractedAt,
      }))
    );

    expect(saved).toHaveLength(3);
    expect(upsert).toHaveBeenCalledTimes(3);

    expect(saved.map(item => `${item.type}:${item.value}`).sort()).toEqual([
      'EMAIL:sales@dhakacraft.com',
      'PHONE:+8801812345678',
      'WHATSAPP:+8801812345678',
    ]);

    for (const record of saved) {
      expect(record.sourceUrl).toBe(PAGE_URL);
      expect(record.extractedAt).toEqual(NOW);
      expect(record.verificationStatus).toBe(VerificationStatus.UNVERIFIED);
    }
  });
});
