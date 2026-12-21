import { describe, expect, it, vi } from 'vitest';
import type {
  Lead,
  LeadSource,
  PrismaClient,
  SearchJobLead,
} from '@dokanmela/db';
import { BraveSearchProvider } from '../src/providers/search/brave-search.provider.js';
import { GooglePlacesProvider } from '../src/providers/discovery/google-places.provider.js';
import { MockDiscoveryProvider } from '../src/providers/discovery/mock-discovery.provider.js';
import type { DiscoveredBusiness } from '../src/providers/discovery/discovery.interface.js';
import { DiscoveryIngestionService } from '../src/services/discovery-ingestion.service.js';
import { PlacesCacheService } from '../src/services/places-cache.service.js';

const NOW = new Date('2026-12-03T10:00:00.000Z');

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function asFetch(fn: ReturnType<typeof vi.fn>): typeof fetch {
  return fn as unknown as typeof fetch;
}

function uniqueConstraintError(field: string): Error {
  return Object.assign(new Error(`Unique constraint failed on ${field}`), {
    code: 'P2002',
    meta: { target: [field] },
  });
}

interface InMemoryState {
  leads: Lead[];
  sources: LeadSource[];
  jobLeads: SearchJobLead[];
  sequence: number;
}

function createInMemoryPrisma(): {
  client: PrismaClient;
  state: InMemoryState;
} {
  const state: InMemoryState = {
    leads: [],
    sources: [],
    jobLeads: [],
    sequence: 0,
  };

  const nextId = (prefix: string): string => `${prefix}-${++state.sequence}`;

  const findLead = (where: Record<string, unknown>): Lead | null => {
    const ownerFilter = 'createdById' in where ? where.createdById : undefined;
    const matchesOwner = (lead: Lead) =>
      ownerFilter === undefined || (lead.createdById ?? null) === ownerFilter;

    if (typeof where.id === 'string') {
      return state.leads.find(lead => lead.id === where.id) ?? null;
    }

    const fbCompound = where.createdById_facebookUrl as
      { createdById: string; facebookUrl: string } | undefined;
    if (fbCompound) {
      return (
        state.leads.find(
          lead =>
            lead.createdById === fbCompound.createdById &&
            lead.facebookUrl === fbCompound.facebookUrl
        ) ?? null
      );
    }

    if (typeof where.facebookUrl === 'string') {
      return (
        state.leads.find(
          lead => matchesOwner(lead) && lead.facebookUrl === where.facebookUrl
        ) ?? null
      );
    }

    const domainCompound = where.createdById_normalizedDomain as
      { createdById: string; normalizedDomain: string } | undefined;
    if (domainCompound) {
      return (
        state.leads.find(
          lead =>
            lead.createdById === domainCompound.createdById &&
            lead.normalizedDomain === domainCompound.normalizedDomain
        ) ?? null
      );
    }

    if (typeof where.normalizedDomain === 'string') {
      return (
        state.leads.find(
          lead =>
            matchesOwner(lead) &&
            lead.normalizedDomain === where.normalizedDomain
        ) ?? null
      );
    }

    const phoneCompound = where.createdById_normalizedPhone as
      { createdById: string; normalizedPhone: string } | undefined;
    if (phoneCompound) {
      return (
        state.leads.find(
          lead =>
            lead.createdById === phoneCompound.createdById &&
            lead.normalizedPhone === phoneCompound.normalizedPhone
        ) ?? null
      );
    }

    if (typeof where.normalizedPhone === 'string') {
      return (
        state.leads.find(
          lead =>
            matchesOwner(lead) && lead.normalizedPhone === where.normalizedPhone
        ) ?? null
      );
    }

    const osmCompound = where.createdById_osmId as
      { createdById: string; osmId: string } | undefined;
    if (osmCompound) {
      return (
        state.leads.find(
          lead =>
            lead.createdById === osmCompound.createdById &&
            lead.osmId === osmCompound.osmId
        ) ?? null
      );
    }

    if (typeof where.osmId === 'string') {
      return (
        state.leads.find(
          lead => matchesOwner(lead) && lead.osmId === where.osmId
        ) ?? null
      );
    }

    return null;
  };

  const matchesSource = (
    source: LeadSource,
    where: Record<string, unknown>
  ): boolean => {
    for (const key of ['leadId', 'provider', 'externalId', 'sourceUrl']) {
      if (key in where && source[key as keyof LeadSource] !== where[key]) {
        return false;
      }
    }

    if (where.lead && typeof where.lead === 'object') {
      const leadWhere = where.lead as { createdById?: string | null };
      if ('createdById' in leadWhere) {
        const linkedLead = state.leads.find(
          candidate => candidate.id === source.leadId
        );
        if ((linkedLead?.createdById ?? null) !== leadWhere.createdById) {
          return false;
        }
      }
    }

    return true;
  };

  const lead = {
    findUnique: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
      findLead(where)
    ),
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
      findLead(where)
    ),
    findMany: vi.fn(
      async ({
        where,
        take,
      }: {
        where?: {
          createdById?: string | null;
          city?: { equals?: string };
        };
        take?: number;
      }) => {
        const city = where?.city?.equals?.toLowerCase();
        const matches = state.leads.filter(candidate => {
          if (
            where &&
            'createdById' in where &&
            (candidate.createdById ?? null) !== where.createdById
          ) {
            return false;
          }
          if (city && candidate.city?.toLowerCase() !== city) {
            return false;
          }
          return true;
        });
        return matches.slice(0, take ?? matches.length);
      }
    ),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const ownerId = (data.createdById as string | null | undefined) ?? null;
      if (
        typeof data.facebookUrl === 'string' &&
        state.leads.some(
          candidate =>
            (candidate.createdById ?? null) === ownerId &&
            candidate.facebookUrl === data.facebookUrl
        )
      ) {
        throw uniqueConstraintError('facebookUrl');
      }

      if (
        typeof data.normalizedDomain === 'string' &&
        state.leads.some(
          candidate =>
            (candidate.createdById ?? null) === ownerId &&
            candidate.normalizedDomain === data.normalizedDomain
        )
      ) {
        throw uniqueConstraintError('normalizedDomain');
      }

      if (
        typeof data.normalizedPhone === 'string' &&
        state.leads.some(
          candidate =>
            (candidate.createdById ?? null) === ownerId &&
            candidate.normalizedPhone === data.normalizedPhone
        )
      ) {
        throw uniqueConstraintError('normalizedPhone');
      }

      const record = {
        id: nextId('lead'),
        createdById: null,
        status: 'NEW',
        facebookUrl: null,
        facebookPageId: null,
        hasActiveFacebook: false,
        websiteUrl: null,
        normalizedDomain: null,
        websiteStatus: 'UNKNOWN',
        websiteCheckedAt: null,
        normalizedPhone: null,
        totalScore: 0,
        createdAt: NOW,
        updatedAt: NOW,
        ...data,
      } as unknown as Lead;

      state.leads.push(record);
      return record;
    }),
  };

  const leadSource = {
    findFirst: vi.fn(
      async ({
        where,
        include,
      }: {
        where: Record<string, unknown>;
        include?: { lead?: boolean };
      }) => {
        const found =
          state.sources.find(source => matchesSource(source, where)) ?? null;

        if (found && include?.lead) {
          return {
            ...found,
            lead: state.leads.find(candidate => candidate.id === found.leadId),
          };
        }

        return found;
      }
    ),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const record = {
        id: nextId('source'),
        metadata: null,
        collectedAt: NOW,
        refreshAfter: null,
        ...data,
      } as unknown as LeadSource;

      state.sources.push(record);
      return record;
    }),
    update: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const index = state.sources.findIndex(source => source.id === where.id);
        const updated = {
          ...state.sources[index],
          ...data,
        } as LeadSource;
        state.sources[index] = updated;
        return updated;
      }
    ),
  };

  const searchJobLead = {
    upsert: vi.fn(
      async ({
        where,
        create,
      }: {
        where: { searchJobId_leadId: { searchJobId: string; leadId: string } };
        update: Record<string, unknown>;
        create: Record<string, unknown>;
      }) => {
        const { searchJobId, leadId } = where.searchJobId_leadId;
        const existing = state.jobLeads.find(
          candidate =>
            candidate.searchJobId === searchJobId && candidate.leadId === leadId
        );

        if (existing) {
          return existing;
        }

        const record = {
          id: nextId('job-lead'),
          ...create,
        } as unknown as SearchJobLead;

        state.jobLeads.push(record);
        return record;
      }
    ),
    findUnique: vi.fn(
      async ({
        where,
      }: {
        where: { searchJobId_leadId: { searchJobId: string; leadId: string } };
      }) =>
        state.jobLeads.find(
          candidate =>
            candidate.searchJobId === where.searchJobId_leadId.searchJobId &&
            candidate.leadId === where.searchJobId_leadId.leadId
        ) ?? null
    ),
  };

  return {
    client: { lead, leadSource, searchJobLead } as unknown as PrismaClient,
    state,
  };
}

describe('discovery pipeline integration', () => {
  it('verifies Google Places results and deduplicates across search jobs by place ID', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        places: [
          {
            id: 'ChIJ-rongdhonu-boutique',
            websiteUri: 'https://rongdhonuboutique.com',
          },
        ],
      })
    );

    const provider = new GooglePlacesProvider({
      apiKey: 'places-key',
      fetchImpl: asFetch(fetchImpl),
    });

    const verification = await provider.verify({
      businessName: 'Rongdhonu Boutique',
      area: 'Dhanmondi, Dhaka',
    });
    expect(verification.placeId).toBe('ChIJ-rongdhonu-boutique');
    expect(verification.hasWebsite).toBe(true);

    const { client, state } = createInMemoryPrisma();
    const ingestion = new DiscoveryIngestionService(client);
    const placesCache = new PlacesCacheService(client);

    const first = await ingestion.ingest({
      searchJobId: 'job-1',
      provider: 'OSM',
      businesses: [
        {
          provider: 'OSM',
          externalId: 'node/101',
          osmId: 'node/101',
          businessName: 'Rongdhonu Boutique',
          category: 'Clothing',
          location: 'House 27, Road 11, Dhanmondi, Dhaka',
          city: 'Dhaka',
          latitude: 23.7465,
          longitude: 90.3762,
          sourceUrl: 'https://www.openstreetmap.org/node/101',
        },
      ],
      now: NOW,
    });

    expect(first.created).toBe(1);
    const leadId = first.results[0].lead.id;

    await placesCache.recordPlaceSource({
      leadId,
      placeId: verification.placeId as string,
      fields: { websiteUri: verification.websiteUri },
      metadata: {
        verifyMode: true,
        hasWebsite: verification.hasWebsite,
      },
      now: NOW,
    });

    const second = await ingestion.ingest({
      searchJobId: 'job-2',
      provider: 'GOOGLE_PLACES',
      businesses: [
        {
          provider: 'GOOGLE_PLACES',
          externalId: verification.placeId,
          googlePlaceId: verification.placeId,
          businessName: 'Rongdhonu Boutique',
          category: 'Clothing',
          location: 'Dhanmondi, Dhaka',
          city: 'Dhaka',
          sourceUrl:
            'https://www.google.com/maps/place/?q=place_id:ChIJ-rongdhonu-boutique',
        },
      ],
      now: NOW,
    });

    expect(second.created).toBe(0);
    expect(second.results[0].matchedBy).toBe('GOOGLE_PLACE_ID');
    expect(state.leads).toHaveLength(1);
    expect(state.jobLeads).toHaveLength(2);

    const [firstJobLead, secondJobLead] = state.jobLeads;
    expect(firstJobLead.isNew).toBe(true);
    expect(secondJobLead.isNew).toBe(false);

    const placesSource = state.sources.find(
      source => source.provider === 'GOOGLE_PLACES'
    );
    expect(placesSource?.externalId).toBe('ChIJ-rongdhonu-boutique');
    expect(placesSource?.refreshAfter).toEqual(
      PlacesCacheService.computeRefreshAfter(NOW)
    );
    // Non-ID Places fields are short-lived and must not become lead columns.
    expect(state.leads[0].businessName).toBe('Rongdhonu Boutique');
  });

  it('deduplicates repeated mock discovery results by Facebook URL and phone', async () => {
    const provider = new MockDiscoveryProvider();
    const discovered = await provider.search({
      category: 'Clothing',
      location: 'Dhaka',
      limit: 50,
    });

    const { client, state } = createInMemoryPrisma();
    const ingestion = new DiscoveryIngestionService(client);
    const total = discovered.businesses.length;

    const first = await ingestion.ingest({
      searchJobId: 'job-1',
      provider: discovered.provider,
      businesses: discovered.businesses,
      now: NOW,
    });

    const second = await ingestion.ingest({
      searchJobId: 'job-2',
      provider: discovered.provider,
      businesses: discovered.businesses,
      now: NOW,
    });

    expect(total).toBeGreaterThan(0);
    expect(first.created).toBe(total);
    expect(second.created).toBe(0);
    expect(second.matched).toBe(total);
    expect(state.leads).toHaveLength(total);
    expect(state.sources).toHaveLength(total);
    expect(state.jobLeads).toHaveLength(total * 2);

    const secondJobLeads = state.jobLeads.filter(
      jobLead => jobLead.searchJobId === 'job-2'
    );
    expect(secondJobLeads.every(jobLead => jobLead.isNew === false)).toBe(true);
  });

  it('parses Brave results into candidates and deduplicates websites and Facebook pages', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        web: {
          results: [
            {
              title: 'Rongdhonu Boutique',
              url: 'https://www.facebook.com/rongdhonuboutique',
              description:
                'Visit our page facebook.com/rongdhonuboutique or rongdhonuboutique.com.',
            },
            {
              title: 'Pioneer Footwear',
              url: 'https://pioneerfootwear.com.bd',
              description: 'Leather shoes in Chattogram.',
            },
          ],
        },
      })
    );

    const provider = new BraveSearchProvider({
      apiKey: 'brave-key',
      fetchImpl: asFetch(fetchImpl),
      minRequestIntervalMs: 0,
      sleep: async () => {},
    });

    const searchResult = await provider.search({ query: 'boutique Dhaka' });

    const businesses: DiscoveredBusiness[] = searchResult.results.map(item => ({
      externalId: null,
      businessName: item.title,
      category: 'Clothing',
      location: 'Dhaka',
      city: 'Dhaka',
      facebookUrl:
        item.candidates?.find(candidate => candidate.isFacebook)?.url ?? null,
      websiteUrl:
        item.candidates?.find(candidate => !candidate.isFacebook)?.url ?? null,
      sourceUrl: item.url,
      metadata: {
        provider: searchResult.provider,
        candidateCount: item.candidates?.length ?? 0,
      },
    }));

    expect(businesses[0].facebookUrl).toBe(
      'https://www.facebook.com/rongdhonuboutique'
    );
    expect(businesses[0].websiteUrl).toBe('https://rongdhonuboutique.com/');
    expect(businesses[1].websiteUrl).toBe('https://pioneerfootwear.com.bd/');

    const { client, state } = createInMemoryPrisma();
    const ingestion = new DiscoveryIngestionService(client);

    await ingestion.ingest({
      searchJobId: 'job-1',
      provider: searchResult.provider,
      businesses,
      now: NOW,
    });

    const second = await ingestion.ingest({
      searchJobId: 'job-2',
      provider: searchResult.provider,
      businesses,
      now: NOW,
    });

    expect(state.leads).toHaveLength(2);
    expect(second.created).toBe(0);
    expect(second.results.map(result => result.matchedBy)).toEqual([
      'FACEBOOK_URL',
      'DOMAIN',
    ]);

    expect(JSON.stringify(state.sources)).not.toContain(
      'Visit our page facebook.com'
    );
    expect(JSON.stringify(state.sources)).not.toContain('Leather shoes');
  });

  it('keeps genuinely distinct discovery results as separate leads', async () => {
    const { client, state } = createInMemoryPrisma();
    const ingestion = new DiscoveryIngestionService(client);

    const summary = await ingestion.ingest({
      searchJobId: 'job-1',
      provider: 'MOCK_DISCOVERY',
      businesses: [
        {
          externalId: 'seed-1',
          businessName: 'Dhaka Threads',
          category: 'Clothing',
          location: 'Mohammadpur, Dhaka',
          city: 'Dhaka',
          facebookUrl: 'https://facebook.com/dhakathreads',
          phone: '+8801512345673',
          sourceUrl: 'https://facebook.com/dhakathreads',
        },
        {
          externalId: 'seed-2',
          businessName: 'Maya Cosmetics',
          category: 'Cosmetics',
          location: 'GEC Circle, Chattogram',
          city: 'Chattogram',
          facebookUrl: 'https://facebook.com/mayacosmetics.ctg',
          phone: '+8801819887766',
          sourceUrl: 'https://facebook.com/mayacosmetics.ctg',
        },
      ],
      now: NOW,
    });

    expect(summary.created).toBe(2);
    expect(state.leads).toHaveLength(2);
    expect(state.leads.map(lead => lead.businessName).sort()).toEqual([
      'Dhaka Threads',
      'Maya Cosmetics',
    ]);
  });
});
