import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Lead, PrismaClient } from '@dokanmela/db';
import {
  DedupService,
  FUZZY_MATCH_THRESHOLD,
  type DedupCandidate,
} from '../src/services/dedup.service.js';

function createMockClient() {
  const lead = {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
  };
  const leadSource = {
    findFirst: vi.fn(),
  };

  return {
    client: { lead, leadSource } as unknown as PrismaClient,
    lead,
    leadSource,
  };
}

function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    createdById: 'user-1',
    businessName: 'Aarong Boutique',
    normalizedName: 'aarong boutique',
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    address: null,
    city: 'Dhaka',
    status: 'NEW',
    firstDiscoveredByJobId: null,
    facebookUrl: null,
    facebookPageId: null,
    hasActiveFacebook: false,
    websiteUrl: null,
    normalizedDomain: null,
    websiteStatus: 'UNKNOWN',
    websiteCheckedAt: null,
    normalizedPhone: null,
    totalScore: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Lead;
}

function makeCandidate(
  overrides: Partial<DedupCandidate> = {}
): DedupCandidate {
  return {
    createdById: 'user-1',
    businessName: 'Aarong Boutique',
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    city: 'Dhaka',
    ...overrides,
  };
}

describe('DedupService', () => {
  let mock: ReturnType<typeof createMockClient>;
  let service: DedupService;

  beforeEach(() => {
    mock = createMockClient();
    mock.lead.findUnique.mockResolvedValue(null);
    mock.lead.findFirst.mockResolvedValue(null);
    mock.lead.findMany.mockResolvedValue([]);
    mock.leadSource.findFirst.mockResolvedValue(null);
    service = new DedupService(mock.client);
  });

  it('matches by Google Place ID first and skips later lookups', async () => {
    const existing = makeLead({ id: 'place-lead' });
    mock.leadSource.findFirst.mockResolvedValue({ lead: existing });

    const result = await service.findOrCreateLead(
      makeCandidate({
        source: {
          provider: 'GOOGLE_PLACES',
          externalId: 'place-123',
        },
      })
    );

    expect(result.isNew).toBe(false);
    expect(result.matchedBy).toBe('GOOGLE_PLACE_ID');
    expect(result.lead.id).toBe('place-lead');
    expect(mock.leadSource.findFirst).toHaveBeenCalledWith({
      where: {
        provider: 'GOOGLE_PLACES',
        externalId: 'place-123',
        lead: { createdById: 'user-1' },
      },
      include: { lead: true },
    });
    expect(mock.lead.findUnique).not.toHaveBeenCalled();
    expect(mock.lead.findFirst).not.toHaveBeenCalled();
    expect(mock.lead.findMany).not.toHaveBeenCalled();
  });

  it('matches by canonical Facebook URL', async () => {
    const existing = makeLead({
      id: 'fb-lead',
      facebookUrl: 'https://facebook.com/aarongbd',
    });
    mock.lead.findUnique.mockImplementation(
      async (args: { where: Record<string, unknown> }) =>
        'createdById_facebookUrl' in args.where ? existing : null
    );

    const result = await service.findOrCreateLead(
      makeCandidate({ facebookUrl: ' https://facebook.com/aarongbd ' })
    );

    expect(result.isNew).toBe(false);
    expect(result.matchedBy).toBe('FACEBOOK_URL');
    expect(mock.lead.findUnique).toHaveBeenCalledWith({
      where: {
        createdById_facebookUrl: {
          createdById: 'user-1',
          facebookUrl: 'https://facebook.com/aarongbd',
        },
      },
    });
    expect(mock.lead.findMany).not.toHaveBeenCalled();
  });

  it('matches by normalized domain derived from a website URL', async () => {
    const existing = makeLead({
      id: 'domain-lead',
      normalizedDomain: 'aarong.com',
    });
    mock.lead.findUnique.mockImplementation(
      async (args: { where: Record<string, unknown> }) =>
        'createdById_normalizedDomain' in args.where ? existing : null
    );

    const result = await service.findOrCreateLead(
      makeCandidate({ websiteUrl: 'https://www.aarong.com/shop' })
    );

    expect(result.matchedBy).toBe('DOMAIN');
    expect(result.lead.id).toBe('domain-lead');
    expect(mock.lead.findUnique).toHaveBeenCalledWith({
      where: {
        createdById_normalizedDomain: {
          createdById: 'user-1',
          normalizedDomain: 'aarong.com',
        },
      },
    });
  });

  it('matches by E.164 normalized phone', async () => {
    const existing = makeLead({
      id: 'phone-lead',
      normalizedPhone: '+8801712345678',
    });
    mock.lead.findUnique.mockImplementation(
      async (args: { where: Record<string, unknown> }) =>
        'createdById_normalizedPhone' in args.where ? existing : null
    );

    const result = await service.findOrCreateLead(
      makeCandidate({ normalizedPhone: '01712-345678' })
    );

    expect(result.matchedBy).toBe('PHONE');
    expect(result.lead.id).toBe('phone-lead');
    expect(mock.lead.findUnique).toHaveBeenCalledWith({
      where: {
        createdById_normalizedPhone: {
          createdById: 'user-1',
          normalizedPhone: '+8801712345678',
        },
      },
    });
  });

  it('matches by fuzzy business name within the same city and user', async () => {
    const existing = makeLead({
      id: 'fuzzy-lead',
      businessName: 'Aarong Boutique & Crafts',
    });
    mock.lead.findMany.mockResolvedValue([
      makeLead({ id: 'other-lead', businessName: 'Maya Cosmetics' }),
      existing,
    ]);

    const result = await service.findOrCreateLead(
      makeCandidate({ businessName: 'aarong boutique crafts' })
    );

    expect(result.isNew).toBe(false);
    expect(result.matchedBy).toBe('FUZZY_NAME_CITY');
    expect(result.lead.id).toBe('fuzzy-lead');
    expect(mock.lead.findMany).toHaveBeenCalledWith({
      where: {
        createdById: 'user-1',
        city: { equals: 'Dhaka', mode: 'insensitive' },
      },
      take: 50,
    });
    expect(FUZZY_MATCH_THRESHOLD).toBe(0.88);
  });

  it('does not fuzzy match when similarity is below the threshold', async () => {
    mock.lead.findMany.mockResolvedValue([
      makeLead({ businessName: 'Maya Cosmetics' }),
    ]);
    mock.lead.create.mockResolvedValue(makeLead({ id: 'new-lead' }));

    const result = await service.findOrCreateLead(
      makeCandidate({ businessName: 'Aarong Boutique' })
    );

    expect(result.isNew).toBe(true);
    expect(result.matchedBy).toBeNull();
    expect(mock.lead.create).toHaveBeenCalledTimes(1);
  });

  it('creates a lead with createdById, normalized name, phone, domain, and Facebook flag', async () => {
    mock.lead.create.mockResolvedValue(makeLead({ id: 'new-lead' }));

    const result = await service.findOrCreateLead(
      makeCandidate({
        createdById: 'user-42',
        businessName: 'Aarong Boutique & Crafts',
        facebookUrl: 'https://facebook.com/aarongbd',
        websiteUrl: 'https://www.aarong.com/',
        normalizedPhone: '01712345678',
      })
    );

    expect(result.isNew).toBe(true);
    expect(mock.lead.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        createdById: 'user-42',
        businessName: 'Aarong Boutique & Crafts',
        normalizedName: 'aarong boutique crafts',
        facebookUrl: 'https://facebook.com/aarongbd',
        hasActiveFacebook: true,
        normalizedDomain: 'aarong.com',
        normalizedPhone: '+8801712345678',
      }),
    });
  });

  it('isolates deduplication across different users for identical business identifiers', async () => {
    const user1Lead = makeLead({
      id: 'lead-user-1',
      createdById: 'user-1',
      facebookUrl: 'https://facebook.com/aarongbd',
      normalizedDomain: 'aarong.com',
      normalizedPhone: '+8801712345678',
    });
    const user2Lead = makeLead({
      id: 'lead-user-2',
      createdById: 'user-2',
      facebookUrl: 'https://facebook.com/aarongbd',
      normalizedDomain: 'aarong.com',
      normalizedPhone: '+8801712345678',
    });

    mock.lead.findUnique.mockImplementation(
      async (args: { where: Record<string, Record<string, unknown>> }) => {
        if (args.where.createdById_facebookUrl?.createdById === 'user-1') {
          return user1Lead;
        }
        return null;
      }
    );
    mock.lead.create.mockResolvedValue(user2Lead);

    const candidate = {
      businessName: 'Aarong Boutique',
      facebookUrl: 'https://facebook.com/aarongbd',
      websiteUrl: 'https://www.aarong.com',
      normalizedPhone: '+8801712345678',
    };

    const user1Result = await service.findOrCreateLead(
      makeCandidate({ createdById: 'user-1', ...candidate })
    );
    const user2Result = await service.findOrCreateLead(
      makeCandidate({ createdById: 'user-2', ...candidate })
    );

    expect(user1Result.isNew).toBe(false);
    expect(user1Result.lead.id).toBe('lead-user-1');
    expect(user2Result.isNew).toBe(true);
    expect(user2Result.lead.id).toBe('lead-user-2');
    expect(mock.lead.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        createdById: 'user-2',
      }),
    });
  });

  it('uses findFirst scoped to createdById=null when candidate has no owner', async () => {
    const unownedLead = makeLead({
      id: 'unowned-lead',
      createdById: null,
      facebookUrl: 'https://facebook.com/unowned',
    });
    mock.lead.findFirst.mockResolvedValue(unownedLead);

    const result = await service.findOrCreateLead(
      makeCandidate({
        createdById: null,
        facebookUrl: 'https://facebook.com/unowned',
      })
    );

    expect(result.isNew).toBe(false);
    expect(result.matchedBy).toBe('FACEBOOK_URL');
    expect(mock.lead.findFirst).toHaveBeenCalledWith({
      where: {
        createdById: null,
        facebookUrl: 'https://facebook.com/unowned',
      },
    });
  });

  it('resolves a P2002 creation race by returning the winning lead', async () => {
    const existing = makeLead({
      id: 'winner-lead',
      facebookUrl: 'https://facebook.com/aarongbd',
    });
    mock.lead.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
    );
    mock.lead.findUnique.mockImplementation(
      async (args: { where: Record<string, unknown> }) =>
        'createdById_facebookUrl' in args.where ? existing : null
    );

    const result = await service.createLead(
      makeCandidate({ facebookUrl: 'https://facebook.com/aarongbd' })
    );

    expect(result.isNew).toBe(false);
    expect(result.matchedBy).toBe('RACE_CONDITION');
    expect(result.lead.id).toBe('winner-lead');
  });

  it('rethrows non-unique-constraint creation errors', async () => {
    mock.lead.create.mockRejectedValue(new Error('database offline'));

    await expect(service.createLead(makeCandidate())).rejects.toThrow(
      'database offline'
    );
  });
});
