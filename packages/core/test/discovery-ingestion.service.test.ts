import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Lead,
  LeadSource,
  PrismaClient,
  SearchJobLead,
} from '@dokanmela/db';
import type { DiscoveredBusiness } from '../src/providers/discovery/discovery.interface.js';
import type { DedupService } from '../src/services/dedup.service.js';
import { PlacesCacheService } from '../src/services/places-cache.service.js';
import { DiscoveryIngestionService } from '../src/services/discovery-ingestion.service.js';

const NOW = new Date('2026-12-03T10:00:00.000Z');

function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    businessName: 'Rongdhonu Boutique',
    normalizedName: 'rongdhonu boutique',
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    address: 'House 27, Road 11, Dhanmondi',
    city: 'Dhaka',
    status: 'NEW',
    firstDiscoveredByJobId: 'job-1',
    facebookUrl: 'https://facebook.com/rongdhonuboutique',
    facebookPageId: null,
    hasActiveFacebook: true,
    websiteUrl: null,
    normalizedDomain: null,
    websiteStatus: 'UNKNOWN',
    websiteCheckedAt: null,
    normalizedPhone: '+8801712345678',
    totalScore: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as Lead;
}

function makeJobLead(overrides: Partial<SearchJobLead> = {}): SearchJobLead {
  return {
    id: 'job-lead-1',
    searchJobId: 'job-1',
    leadId: 'lead-1',
    isNew: true,
    discoveredAt: NOW,
    ...overrides,
  };
}

function makeSource(overrides: Partial<LeadSource> = {}): LeadSource {
  return {
    id: 'source-1',
    leadId: 'lead-1',
    provider: 'GOOGLE_PLACES',
    externalId: 'place-1',
    sourceUrl: 'https://www.google.com/maps/place/?q=place_id:place-1',
    metadata: {},
    collectedAt: NOW,
    refreshAfter: PlacesCacheService.computeRefreshAfter(NOW),
    ...overrides,
  };
}

function makeBusiness(
  overrides: Partial<DiscoveredBusiness> = {}
): DiscoveredBusiness {
  return {
    externalId: 'place-1',
    businessName: 'Rongdhonu Boutique',
    category: 'Clothing',
    location: 'Dhanmondi, Dhaka',
    address: 'House 27, Road 11, Dhanmondi',
    city: 'Dhaka',
    websiteUrl: null,
    facebookUrl: 'https://facebook.com/rongdhonuboutique',
    phone: '01712345678',
    sourceUrl: 'https://www.google.com/maps/place/?q=place_id:place-1',
    metadata: { mock: true },
    ...overrides,
  };
}

function createMockClient() {
  const leadSource = {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
  const searchJobLead = {
    upsert: vi.fn(),
    findUnique: vi.fn(),
  };

  return {
    client: { leadSource, searchJobLead } as unknown as PrismaClient,
    leadSource,
    searchJobLead,
  };
}

function createMockDedup() {
  return { findOrCreateLead: vi.fn() };
}

describe('DiscoveryIngestionService', () => {
  let mock: ReturnType<typeof createMockClient>;
  let dedup: ReturnType<typeof createMockDedup>;
  let service: DiscoveryIngestionService;

  beforeEach(() => {
    mock = createMockClient();
    dedup = createMockDedup();
    mock.leadSource.findFirst.mockResolvedValue(null);
    mock.leadSource.create.mockImplementation(async ({ data }) =>
      makeSource(data as Partial<LeadSource>)
    );
    mock.leadSource.update.mockImplementation(async ({ data }) =>
      makeSource(data as Partial<LeadSource>)
    );
    mock.searchJobLead.upsert.mockImplementation(async ({ create }) =>
      makeJobLead(create as Partial<SearchJobLead>)
    );
    service = new DiscoveryIngestionService(
      mock.client,
      dedup as unknown as DedupService
    );
  });

  it('runs each business through deduplication and links it to the search job', async () => {
    const lead = makeLead();
    dedup.findOrCreateLead.mockResolvedValue({
      lead,
      isNew: true,
      matchedBy: null,
    });

    const summary = await service.ingest({
      searchJobId: 'job-1',
      provider: 'GOOGLE_PLACES',
      businesses: [makeBusiness()],
      now: NOW,
    });

    expect(dedup.findOrCreateLead).toHaveBeenCalledWith(
      expect.objectContaining({
        businessName: 'Rongdhonu Boutique',
        category: 'Clothing',
        city: 'Dhaka',
        facebookUrl: 'https://facebook.com/rongdhonuboutique',
        normalizedPhone: '01712345678',
        firstDiscoveredByJobId: 'job-1',
        source: expect.objectContaining({
          provider: 'GOOGLE_PLACES',
          externalId: 'place-1',
        }),
      })
    );

    expect(mock.leadSource.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        leadId: 'lead-1',
        provider: 'GOOGLE_PLACES',
        externalId: 'place-1',
        collectedAt: NOW,
        refreshAfter: PlacesCacheService.computeRefreshAfter(NOW),
      }),
    });

    expect(mock.searchJobLead.upsert).toHaveBeenCalledWith({
      where: { searchJobId_leadId: { searchJobId: 'job-1', leadId: 'lead-1' } },
      update: {},
      create: {
        searchJobId: 'job-1',
        leadId: 'lead-1',
        isNew: true,
        discoveredAt: NOW,
      },
    });

    expect(summary).toMatchObject({
      processed: 1,
      created: 1,
      matched: 0,
      skipped: 0,
    });
    expect(summary.results[0].isNewLead).toBe(true);
  });

  it('ingests an identical business twice without duplicating the lead source', async () => {
    const lead = makeLead();
    const existingSource = makeSource();

    dedup.findOrCreateLead
      .mockResolvedValueOnce({ lead, isNew: true, matchedBy: null })
      .mockResolvedValueOnce({
        lead,
        isNew: false,
        matchedBy: 'GOOGLE_PLACE_ID',
      });

    mock.leadSource.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existingSource);

    await service.ingest({
      searchJobId: 'job-1',
      provider: 'GOOGLE_PLACES',
      businesses: [makeBusiness()],
      now: NOW,
    });

    const second = await service.ingest({
      searchJobId: 'job-2',
      provider: 'GOOGLE_PLACES',
      businesses: [makeBusiness()],
      now: NOW,
    });

    expect(mock.leadSource.create).toHaveBeenCalledTimes(1);
    expect(mock.leadSource.update).toHaveBeenCalledTimes(1);
    expect(mock.searchJobLead.upsert).toHaveBeenCalledTimes(2);
    expect(mock.searchJobLead.upsert).toHaveBeenLastCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ searchJobId: 'job-2', isNew: false }),
      })
    );
    expect(second.results[0].matchedBy).toBe('GOOGLE_PLACE_ID');
  });

  it('does not assign a TTL to non-Places provider sources', async () => {
    const lead = makeLead();
    dedup.findOrCreateLead.mockResolvedValue({
      lead,
      isNew: true,
      matchedBy: null,
    });

    await service.ingest({
      searchJobId: 'job-1',
      provider: 'BRAVE_SEARCH',
      businesses: [makeBusiness({ externalId: null })],
      now: NOW,
    });

    expect(mock.leadSource.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: 'BRAVE_SEARCH',
        refreshAfter: null,
      }),
    });
  });

  it('skips source recording when there is no external ID or URL', async () => {
    const lead = makeLead();
    dedup.findOrCreateLead.mockResolvedValue({
      lead,
      isNew: true,
      matchedBy: null,
    });

    const summary = await service.ingest({
      searchJobId: 'job-1',
      provider: 'BRAVE_SEARCH',
      businesses: [makeBusiness({ externalId: null, sourceUrl: null })],
      now: NOW,
    });

    expect(mock.leadSource.create).not.toHaveBeenCalled();
    expect(summary.results[0].source).toBeNull();
  });

  it('aggregates counts across multiple businesses', async () => {
    dedup.findOrCreateLead
      .mockResolvedValueOnce({ lead: makeLead(), isNew: true, matchedBy: null })
      .mockResolvedValueOnce({
        lead: makeLead({ id: 'lead-2' }),
        isNew: false,
        matchedBy: 'DOMAIN',
      });

    const summary = await service.ingest({
      searchJobId: 'job-1',
      provider: 'GOOGLE_PLACES',
      businesses: [
        makeBusiness(),
        makeBusiness({ externalId: 'place-2', businessName: 'Maya Cosmetics' }),
      ],
      now: NOW,
    });

    expect(summary.processed).toBe(2);
    expect(summary.created).toBe(1);
    expect(summary.matched).toBe(1);
    expect(summary.results).toHaveLength(2);
  });

  it('throws when the search job ID is missing', async () => {
    await expect(
      service.ingest({
        searchJobId: '  ',
        provider: 'GOOGLE_PLACES',
        businesses: [],
      })
    ).rejects.toThrow(/search job id is required/i);
  });

  it('throws when the provider is missing', async () => {
    await expect(
      service.ingest({ searchJobId: 'job-1', provider: '', businesses: [] })
    ).rejects.toThrow(/provider name is required/i);
  });

  it('recovers from a SearchJobLead unique constraint race', async () => {
    dedup.findOrCreateLead.mockResolvedValue({
      lead: makeLead(),
      isNew: true,
      matchedBy: null,
    });
    mock.searchJobLead.upsert.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
    );
    mock.searchJobLead.findUnique.mockResolvedValue(makeJobLead());

    const summary = await service.ingest({
      searchJobId: 'job-1',
      provider: 'GOOGLE_PLACES',
      businesses: [makeBusiness()],
      now: NOW,
    });

    expect(mock.searchJobLead.findUnique).toHaveBeenCalledWith({
      where: { searchJobId_leadId: { searchJobId: 'job-1', leadId: 'lead-1' } },
    });
    expect(summary.results[0].searchJobLead.id).toBe('job-lead-1');
  });
});
