import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  ContactType,
  JobStage,
  JobStatus,
  JobType,
  VerificationStatus,
  WebsiteStatus,
  type PrismaClient,
} from '@dokanmela/db';
import {
  AiLeadQualificationService,
  ScoringService,
  WebsiteCheckerService,
} from '@dokanmela/core';

interface QueuedBullJob {
  id: string;
  name: string;
  data: unknown;
  opts: Record<string, unknown>;
  attemptsMade: number;
  progressHistory: Array<number | object>;
  updateProgress: ReturnType<typeof vi.fn>;
}

const broker = vi.hoisted(() => {
  const queues = new Map<
    string,
    {
      name: string;
      jobs: Map<string, QueuedBullJob>;
      close: ReturnType<typeof vi.fn>;
    }
  >();
  const workers = new Map<
    string,
    {
      name: string;
      processor: (job: QueuedBullJob) => Promise<unknown>;
      pause: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    }
  >();
  const redisPing = vi.fn(async () => 'PONG');
  const redisQuit = vi.fn(async () => 'OK');
  const redisOn = vi.fn();
  let autoId = 0;

  async function dispatch(
    queueName: string,
    name: string,
    data: unknown,
    opts: Record<string, unknown> = {},
    attemptsMade = 0
  ): Promise<{ job: QueuedBullJob; deduplicated: boolean; result: unknown }> {
    const queue = queues.get(queueName);
    const requestedId = typeof opts.jobId === 'string' ? opts.jobId : null;

    if (queue && requestedId && queue.jobs.has(requestedId)) {
      return {
        job: queue.jobs.get(requestedId)!,
        deduplicated: true,
        result: undefined,
      };
    }

    autoId += 1;
    const jobId = requestedId ?? `${queueName}-${autoId}`;
    const progressHistory: Array<number | object> = [];
    const job: QueuedBullJob = {
      id: jobId,
      name,
      data,
      opts,
      attemptsMade,
      progressHistory,
      updateProgress: vi.fn(async (progress: number | object) => {
        progressHistory.push(progress);
      }),
    };

    if (queue) {
      queue.jobs.set(jobId, job);
    }

    const worker = workers.get(queueName);
    const result = worker ? await worker.processor(job) : undefined;
    return { job, deduplicated: false, result };
  }

  return {
    queues,
    workers,
    redisPing,
    redisQuit,
    redisOn,
    dispatch,
    reset() {
      queues.clear();
      workers.clear();
      autoId = 0;
      redisPing.mockClear();
      redisQuit.mockClear();
      redisOn.mockClear();
    },
  };
});

vi.mock('bullmq', () => ({
  Queue: class InMemoryQueue {
    public readonly name: string;
    public readonly options: unknown;
    public readonly close = vi.fn(async () => undefined);
    private readonly jobs = new Map<string, QueuedBullJob>();

    constructor(name: string, options: unknown) {
      this.name = name;
      this.options = options;
      broker.queues.set(name, {
        name,
        jobs: this.jobs,
        close: this.close,
      });
    }

    async add(
      name: string,
      data: unknown,
      opts: Record<string, unknown> = {}
    ): Promise<QueuedBullJob & { result: unknown; deduplicated: boolean }> {
      const outcome = await broker.dispatch(this.name, name, data, opts);
      return {
        ...outcome.job,
        result: outcome.result,
        deduplicated: outcome.deduplicated,
      };
    }
  },
  Worker: class InMemoryWorker {
    public readonly name: string;
    public readonly options: unknown;
    public readonly pause = vi.fn(async () => undefined);
    public readonly close = vi.fn(async () => undefined);

    constructor(
      name: string,
      processor: (job: QueuedBullJob) => Promise<unknown>,
      options: unknown
    ) {
      this.name = name;
      this.options = options;
      broker.workers.set(name, {
        name,
        processor,
        pause: this.pause,
        close: this.close,
      });
    }
  },
}));

vi.mock('ioredis', () => ({
  Redis: class InMemoryRedis {
    public readonly options: unknown;
    public readonly ping = broker.redisPing;
    public readonly quit = broker.redisQuit;
    public readonly on = broker.redisOn;

    constructor(options: unknown) {
      this.options = options;
    }
  },
}));

import { startWorkerDaemon } from '../src/index.js';
import {
  buildBrowserInspectJobId,
  buildDiscoveryJobId,
  buildQualificationJobId,
  buildVerificationJobId,
  toBullMqSafeJobId,
} from '../src/utils/job-id.js';

const NOW = new Date('2026-12-13T17:00:00.000Z');
const MOCK_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  USE_MOCK_PROVIDERS: 'true',
  GEMINI_API_KEY: '',
  GEMINI_MODEL: 'gemini-2.5-flash',
};

interface StoredSearchJob {
  id: string;
  status: JobStatus;
  stage: JobStage;
  category: string;
  location: string;
  keywords: string[];
  leadLimit: number;
  requireFacebook: boolean;
  requirePhone: boolean;
  noWebsiteOnly: boolean;
  includeUnknownWebsite: boolean;
  progress: number;
  totalFound: number;
  qualifiedCount: number;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredJobRun {
  id: string;
  searchJobId: string;
  jobType: JobType;
  bullmqJobId: string;
  status: JobStatus;
  attempts: number;
  startedAt: Date | null;
  finishedAt: Date | null;
  errorMessage: string | null;
  errorStack: string | null;
  createdAt: Date;
}

interface StoredLead {
  id: string;
  businessName: string;
  normalizedName: string;
  category: string;
  location: string;
  address: string | null;
  city: string | null;
  facebookUrl: string | null;
  facebookPageId: string | null;
  hasActiveFacebook: boolean;
  websiteUrl: string | null;
  normalizedDomain: string | null;
  websiteStatus: WebsiteStatus;
  websiteCheckedAt: Date | null;
  normalizedPhone: string | null;
  totalScore: number;
  firstDiscoveredByJobId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredLeadSource {
  id: string;
  leadId: string;
  provider: string;
  externalId: string | null;
  sourceUrl: string | null;
  metadata: unknown;
  collectedAt: Date;
  refreshAfter: Date | null;
}

interface StoredSearchJobLead {
  id: string;
  searchJobId: string;
  leadId: string;
  isNew: boolean;
  discoveredAt: Date;
}

interface StoredLeadContact {
  id: string;
  leadId: string;
  type: ContactType;
  value: string;
  sourceUrl: string;
  verificationStatus: VerificationStatus;
  extractedAt: Date;
}

interface StoredAiQualification {
  id: string;
  leadId: string;
  businessSummary: string;
  identifiedProducts: string[];
  hasProductShowcase: boolean;
  productEvidenceSnippet: string | null;
  productEvidenceUrl: string | null;
  hasOnlineOrdering: boolean;
  orderingEvidenceSnippet: string | null;
  orderingEvidenceUrl: string | null;
  dokanMelaFitPitch: string;
  recommendedOutreach: string;
  outreachLanguage: string;
  evidenceHash: string;
  rawModelResponse: unknown;
  qualifiedAt: Date;
}

interface StoredLeadScore {
  id: string;
  leadId: string;
  activeFacebookScore: number;
  noWebsiteScore: number;
  phoneAvailableScore: number;
  emailAvailableScore: number;
  productActivityScore: number;
  onlineOrderingScore: number;
  totalScore: number;
  calculatedAt: Date;
}

interface StoredActivityLog {
  id: string;
  userId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: Date;
}

function makeUniqueError(target: string) {
  return Object.assign(new Error(`Unique constraint failed on ${target}`), {
    code: 'P2002',
    meta: { target: [target] },
  });
}

function createInMemoryPrismaStore() {
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  const searchJobs = new Map<string, StoredSearchJob>();
  const jobRuns = new Map<string, StoredJobRun>();
  const leads = new Map<string, StoredLead>();
  const leadSources: StoredLeadSource[] = [];
  const searchJobLeads: StoredSearchJobLead[] = [];
  const leadContacts: StoredLeadContact[] = [];
  const aiQualifications = new Map<string, StoredAiQualification>();
  const leadScores = new Map<string, StoredLeadScore>();
  const appSettings = new Map<string, unknown>([['outreachLanguage', 'bn']]);
  const users = new Map<string, { id: string }>([['user-1', { id: 'user-1' }]]);
  const activityLogs: StoredActivityLog[] = [];
  const stageTransitions: Array<{
    searchJobId: string;
    status: JobStatus;
    stage: JobStage;
    progress: number;
    totalFound: number;
    qualifiedCount: number;
    errorMessage: string | null;
  }> = [];

  const findJobRunKey = (searchJobId: string, bullmqJobId: string) =>
    `${searchJobId}::${bullmqJobId}`;

  const hydrateLead = (
    lead: StoredLead,
    include?: Record<string, boolean>
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = { ...lead };
    if (include?.contacts) {
      out.contacts = leadContacts.filter(c => c.leadId === lead.id);
    }
    if (include?.sources) {
      out.sources = leadSources.filter(s => s.leadId === lead.id);
    }
    if (include?.aiQualification) {
      out.aiQualification = aiQualifications.get(lead.id) ?? null;
    }
    if (include?.scoreBreakdown) {
      out.scoreBreakdown = leadScores.get(lead.id) ?? null;
    }
    return out;
  };

  const client = {
    $disconnect: vi.fn(async () => undefined),
    searchJob: {
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          searchJobs.get(where.id) ?? null
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<StoredSearchJob>;
        }) => {
          const existing = searchJobs.get(where.id);
          if (!existing) {
            throw new Error(`SearchJob not found: ${where.id}`);
          }
          const updated: StoredSearchJob = {
            ...existing,
            ...data,
            updatedAt: NOW,
          };
          searchJobs.set(where.id, updated);
          stageTransitions.push({
            searchJobId: updated.id,
            status: updated.status,
            stage: updated.stage,
            progress: updated.progress,
            totalFound: updated.totalFound,
            qualifiedCount: updated.qualifiedCount,
            errorMessage: updated.errorMessage,
          });
          return updated;
        }
      ),
    },
    jobRun: {
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: {
            searchJobId_bullmqJobId: {
              searchJobId: string;
              bullmqJobId: string;
            };
          };
          create: Omit<
            StoredJobRun,
            | 'id'
            | 'createdAt'
            | 'startedAt'
            | 'finishedAt'
            | 'errorMessage'
            | 'errorStack'
          > &
            Partial<StoredJobRun>;
          update: Partial<StoredJobRun>;
        }) => {
          const key = findJobRunKey(
            where.searchJobId_bullmqJobId.searchJobId,
            where.searchJobId_bullmqJobId.bullmqJobId
          );
          const existing = jobRuns.get(key);
          if (existing) {
            const updated: StoredJobRun = { ...existing, ...update };
            jobRuns.set(key, updated);
            return updated;
          }
          const created: StoredJobRun = {
            id: nextId('run'),
            searchJobId: create.searchJobId,
            jobType: create.jobType,
            bullmqJobId: create.bullmqJobId,
            status: create.status ?? JobStatus.PENDING,
            attempts: create.attempts ?? 0,
            startedAt: create.startedAt ?? null,
            finishedAt: create.finishedAt ?? null,
            errorMessage: create.errorMessage ?? null,
            errorStack: create.errorStack ?? null,
            createdAt: NOW,
          };
          jobRuns.set(key, created);
          return created;
        }
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: {
            searchJobId_bullmqJobId: {
              searchJobId: string;
              bullmqJobId: string;
            };
          };
          data: Partial<StoredJobRun>;
        }) => {
          const key = findJobRunKey(
            where.searchJobId_bullmqJobId.searchJobId,
            where.searchJobId_bullmqJobId.bullmqJobId
          );
          const existing = jobRuns.get(key);
          if (!existing) {
            throw new Error(`JobRun not found for ${key}`);
          }
          const updated: StoredJobRun = { ...existing, ...data };
          jobRuns.set(key, updated);
          return updated;
        }
      ),
    },
    lead: {
      findUnique: vi.fn(
        async ({
          where,
          include,
        }: {
          where: {
            id?: string;
            facebookUrl?: string;
            normalizedDomain?: string;
            normalizedPhone?: string;
          };
          include?: Record<string, boolean>;
        }) => {
          let found: StoredLead | undefined;
          if (where.id) {
            found = leads.get(where.id);
          } else if (where.facebookUrl) {
            found = [...leads.values()].find(
              l => l.facebookUrl === where.facebookUrl
            );
          } else if (where.normalizedDomain) {
            found = [...leads.values()].find(
              l => l.normalizedDomain === where.normalizedDomain
            );
          } else if (where.normalizedPhone) {
            found = [...leads.values()].find(
              l => l.normalizedPhone === where.normalizedPhone
            );
          }
          return found ? hydrateLead(found, include) : null;
        }
      ),
      findMany: vi.fn(
        async ({
          where,
          take,
        }: {
          where?: { city?: { equals?: string; mode?: string } };
          take?: number;
        } = {}) => {
          let rows = [...leads.values()];
          const cityEquals = where?.city?.equals;
          if (cityEquals) {
            rows = rows.filter(
              l => l.city?.toLowerCase() === cityEquals.toLowerCase()
            );
          }
          return typeof take === 'number' ? rows.slice(0, take) : rows;
        }
      ),
      create: vi.fn(
        async ({
          data,
        }: {
          data: Partial<StoredLead> & {
            businessName: string;
            normalizedName: string;
            category: string;
            location: string;
          };
        }) => {
          for (const existing of leads.values()) {
            if (data.facebookUrl && existing.facebookUrl === data.facebookUrl) {
              throw makeUniqueError('facebookUrl');
            }
            if (
              data.normalizedDomain &&
              existing.normalizedDomain === data.normalizedDomain
            ) {
              throw makeUniqueError('normalizedDomain');
            }
            if (
              data.normalizedPhone &&
              existing.normalizedPhone === data.normalizedPhone
            ) {
              throw makeUniqueError('normalizedPhone');
            }
          }

          const created: StoredLead = {
            id: data.id ?? nextId('lead'),
            businessName: data.businessName,
            normalizedName: data.normalizedName,
            category: data.category,
            location: data.location,
            address: data.address ?? null,
            city: data.city ?? null,
            facebookUrl: data.facebookUrl ?? null,
            facebookPageId: data.facebookPageId ?? null,
            hasActiveFacebook: data.hasActiveFacebook ?? false,
            websiteUrl: data.websiteUrl ?? null,
            normalizedDomain: data.normalizedDomain ?? null,
            websiteStatus: data.websiteStatus ?? WebsiteStatus.UNKNOWN,
            websiteCheckedAt: data.websiteCheckedAt ?? null,
            normalizedPhone: data.normalizedPhone ?? null,
            totalScore: data.totalScore ?? 0,
            firstDiscoveredByJobId: data.firstDiscoveredByJobId ?? null,
            createdAt: NOW,
            updatedAt: NOW,
          };
          leads.set(created.id, created);
          return created;
        }
      ),
      update: vi.fn(
        async ({
          where,
          data,
          include,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
          include?: Record<string, boolean>;
        }) => {
          const existing = leads.get(where.id);
          if (!existing) {
            throw new Error(`Lead not found: ${where.id}`);
          }

          const domain = data.normalizedDomain as string | null | undefined;
          if (domain) {
            const conflict = [...leads.values()].find(
              l => l.id !== where.id && l.normalizedDomain === domain
            );
            if (conflict) {
              throw makeUniqueError('normalizedDomain');
            }
          }

          const { scoreBreakdown, ...scalarUpdates } = data;
          const updated: StoredLead = {
            ...existing,
            ...(scalarUpdates as Partial<StoredLead>),
            updatedAt: NOW,
          };
          leads.set(where.id, updated);

          if (
            scoreBreakdown &&
            typeof scoreBreakdown === 'object' &&
            'upsert' in scoreBreakdown
          ) {
            const upsertArgs = (
              scoreBreakdown as {
                upsert: {
                  create: Omit<StoredLeadScore, 'id' | 'leadId'>;
                  update: Omit<StoredLeadScore, 'id' | 'leadId'>;
                };
              }
            ).upsert;
            const prevScore = leadScores.get(where.id);
            const payload = prevScore ? upsertArgs.update : upsertArgs.create;
            const savedScore: StoredLeadScore = {
              id: prevScore?.id ?? nextId('score'),
              leadId: where.id,
              ...payload,
            };
            leadScores.set(where.id, savedScore);
          }

          return hydrateLead(updated, include);
        }
      ),
    },
    leadSource: {
      findFirst: vi.fn(
        async ({
          where,
          include,
        }: {
          where: {
            leadId?: string;
            provider?: string;
            externalId?: string;
            sourceUrl?: string;
          };
          include?: { lead?: boolean };
        }) => {
          const match = leadSources.find(s => {
            if (where.leadId && s.leadId !== where.leadId) return false;
            if (where.provider && s.provider !== where.provider) return false;
            if (where.externalId && s.externalId !== where.externalId)
              return false;
            if (where.sourceUrl && s.sourceUrl !== where.sourceUrl)
              return false;
            return true;
          });
          if (!match) return null;
          if (include?.lead) {
            return { ...match, lead: leads.get(match.leadId) ?? null };
          }
          return match;
        }
      ),
      findMany: vi.fn(async ({ where }: { where: { leadId: string } }) =>
        leadSources.filter(s => s.leadId === where.leadId)
      ),
      create: vi.fn(
        async ({ data }: { data: Omit<StoredLeadSource, 'id'> }) => {
          const created: StoredLeadSource = {
            id: nextId('src'),
            leadId: data.leadId,
            provider: data.provider,
            externalId: data.externalId ?? null,
            sourceUrl: data.sourceUrl ?? null,
            metadata: data.metadata ?? null,
            collectedAt: data.collectedAt ?? NOW,
            refreshAfter: data.refreshAfter ?? null,
          };
          leadSources.push(created);
          return created;
        }
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Partial<StoredLeadSource>;
        }) => {
          const idx = leadSources.findIndex(s => s.id === where.id);
          if (idx === -1) {
            throw new Error(`LeadSource not found: ${where.id}`);
          }
          leadSources[idx] = { ...leadSources[idx], ...data };
          return leadSources[idx];
        }
      ),
    },
    searchJobLead: {
      findFirst: vi.fn(
        async ({ where }: { where: { leadId: string } }) =>
          searchJobLeads.find(link => link.leadId === where.leadId) ?? null
      ),
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: {
            searchJobId_leadId: { searchJobId: string; leadId: string };
          };
          create: Omit<StoredSearchJobLead, 'id'>;
          update: Partial<StoredSearchJobLead>;
        }) => {
          const idx = searchJobLeads.findIndex(
            link =>
              link.searchJobId === where.searchJobId_leadId.searchJobId &&
              link.leadId === where.searchJobId_leadId.leadId
          );
          if (idx >= 0) {
            searchJobLeads[idx] = { ...searchJobLeads[idx], ...update };
            return searchJobLeads[idx];
          }
          const created: StoredSearchJobLead = {
            id: nextId('sjl'),
            ...create,
          };
          searchJobLeads.push(created);
          return created;
        }
      ),
    },
    leadContact: {
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: {
            leadId: string;
            type?: { in?: ContactType[] };
            verificationStatus?: { not?: VerificationStatus };
          };
        }) =>
          leadContacts.find(c => {
            if (c.leadId !== where.leadId) return false;
            if (where.type?.in && !where.type.in.includes(c.type)) return false;
            if (
              where.verificationStatus?.not &&
              c.verificationStatus === where.verificationStatus.not
            ) {
              return false;
            }
            return true;
          }) ?? null
      ),
      findMany: vi.fn(async ({ where }: { where: { leadId: string } }) =>
        leadContacts.filter(c => c.leadId === where.leadId)
      ),
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: {
            leadId_type_value: {
              leadId: string;
              type: ContactType;
              value: string;
            };
          };
          create: Omit<StoredLeadContact, 'id'>;
          update: Partial<StoredLeadContact>;
        }) => {
          const idx = leadContacts.findIndex(
            c =>
              c.leadId === where.leadId_type_value.leadId &&
              c.type === where.leadId_type_value.type &&
              c.value === where.leadId_type_value.value
          );
          if (idx >= 0) {
            leadContacts[idx] = { ...leadContacts[idx], ...update };
            return leadContacts[idx];
          }
          const created: StoredLeadContact = {
            id: nextId('contact'),
            ...create,
          };
          leadContacts.push(created);
          return created;
        }
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: {
            leadId_type_value: {
              leadId: string;
              type: ContactType;
              value: string;
            };
          };
          data: Partial<StoredLeadContact>;
        }) => {
          const idx = leadContacts.findIndex(
            c =>
              c.leadId === where.leadId_type_value.leadId &&
              c.type === where.leadId_type_value.type &&
              c.value === where.leadId_type_value.value
          );
          if (idx === -1) {
            throw new Error('LeadContact not found');
          }
          leadContacts[idx] = { ...leadContacts[idx], ...data };
          return leadContacts[idx];
        }
      ),
    },
    aiQualification: {
      findUnique: vi.fn(
        async ({ where }: { where: { leadId: string } }) =>
          aiQualifications.get(where.leadId) ?? null
      ),
      upsert: vi.fn(
        async ({
          where,
          create,
          update,
        }: {
          where: { leadId: string };
          create: Omit<StoredAiQualification, 'id'>;
          update: Partial<StoredAiQualification>;
        }) => {
          const existing = aiQualifications.get(where.leadId);
          if (existing) {
            const updated = { ...existing, ...update };
            aiQualifications.set(where.leadId, updated);
            return updated;
          }
          const created: StoredAiQualification = {
            id: nextId('aiq'),
            ...create,
          };
          aiQualifications.set(where.leadId, created);
          return created;
        }
      ),
    },
    appSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        appSettings.has(where.key)
          ? { key: where.key, value: appSettings.get(where.key) }
          : null
      ),
    },
    user: {
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          users.get(where.id) ?? null
      ),
    },
    activityLog: {
      create: vi.fn(
        async ({
          data,
        }: {
          data: Omit<StoredActivityLog, 'id' | 'createdAt'>;
        }) => {
          const created: StoredActivityLog = {
            id: nextId('act'),
            ...data,
            createdAt: NOW,
          };
          activityLogs.push(created);
          return created;
        }
      ),
    },
  };

  return {
    prisma: client as unknown as PrismaClient,
    store: {
      searchJobs,
      jobRuns,
      leads,
      leadSources,
      searchJobLeads,
      leadContacts,
      aiQualifications,
      leadScores,
      appSettings,
      activityLogs,
      stageTransitions,
    },
    seedSearchJob(overrides: Partial<StoredSearchJob> = {}): StoredSearchJob {
      const job: StoredSearchJob = {
        id: overrides.id ?? nextId('search-job'),
        status: JobStatus.PENDING,
        stage: JobStage.QUEUED,
        category: 'Clothing',
        location: 'Dhaka',
        keywords: ['boutique'],
        leadLimit: 3,
        requireFacebook: true,
        requirePhone: false,
        noWebsiteOnly: true,
        includeUnknownWebsite: false,
        progress: 0,
        totalFound: 0,
        qualifiedCount: 0,
        errorMessage: null,
        startedAt: null,
        completedAt: null,
        createdById: 'user-1',
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
      };
      searchJobs.set(job.id, job);
      return job;
    },
  };
}

function createStubWebsiteChecker() {
  const probe = vi.fn(async (url: string) => {
    if (url.includes('tanvirfashion')) {
      return {
        requestedUrl: url,
        finalUrl: url,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>Tanvir Fashion House - Official Store</title></head><body>Men fashion collection in Dhaka</body></html>',
        redirects: 0,
        durationMs: 25,
      };
    }

    if (url.includes('parked-craft')) {
      return {
        requestedUrl: url,
        finalUrl: url,
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>Domain for sale</title></head><body>This domain is parked free courtesy of registrar. Buy this domain today.</body></html>',
        redirects: 0,
        durationMs: 18,
      };
    }

    return {
      requestedUrl: url,
      finalUrl: url,
      status: 404,
      contentType: 'text/html',
      body: 'Not Found',
      redirects: 0,
      durationMs: 12,
    };
  });

  return new WebsiteCheckerService({
    http: { probe },
  });
}

describe('Worker Queue Execution Integration Tests', () => {
  beforeEach(() => {
    broker.reset();
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('dispatches a discovery job end-to-end with mock providers and advances all stages to DONE', async () => {
    const db = createInMemoryPrismaStore();
    const searchJob = db.seedSearchJob({
      id: 'sj-e2e-1',
      category: 'Clothing',
      location: 'Dhaka',
      keywords: ['boutique'],
      leadLimit: 3,
      noWebsiteOnly: true,
    });

    const runtime = await startWorkerDaemon({
      database: db.prisma,
      enableBrowserInspection: false,
      discovery: {
        client: db.prisma,
        websiteChecker: createStubWebsiteChecker(),
        env: MOCK_ENV,
      },
    });

    const deterministicJobId = buildDiscoveryJobId(searchJob.id);
    const queued = await runtime.queues.discoveryQueue.add(
      'discover-businesses',
      { searchJobId: searchJob.id, bullmqJobId: deterministicJobId },
      { jobId: toBullMqSafeJobId(deterministicJobId) }
    );

    expect(queued.deduplicated).toBe(false);
    expect(queued.id).toBe('discover-sj-e2e-1');

    // Stage transitions observed on SearchJob in exact pipeline order
    expect(db.store.stageTransitions.map(t => t.stage)).toEqual([
      JobStage.DISCOVERING,
      JobStage.DISCOVERING,
      JobStage.VERIFYING,
      JobStage.VERIFYING,
      JobStage.EXTRACTING,
      JobStage.EXTRACTING,
      JobStage.QUALIFYING,
      JobStage.QUALIFYING,
      JobStage.DONE,
    ]);
    expect(queued.progressHistory).toEqual([
      10, 35, 45, 60, 65, 75, 80, 95, 100,
    ]);

    const finalJob = db.store.searchJobs.get(searchJob.id)!;
    expect(finalJob.status).toBe(JobStatus.COMPLETED);
    expect(finalJob.stage).toBe(JobStage.DONE);
    expect(finalJob.progress).toBe(100);
    expect(finalJob.totalFound).toBe(3);
    // Tanvir Fashion House resolves to HAS_WEBSITE, leaving 2 eligible leads
    expect(finalJob.qualifiedCount).toBe(2);
    expect(finalJob.errorMessage).toBeNull();
    expect(finalJob.completedAt).toBeInstanceOf(Date);

    // Leads, contacts, sources, AI qualifications, and scores were persisted by real core services
    expect(db.store.leads.size).toBe(3);
    expect(db.store.searchJobLeads).toHaveLength(3);
    expect(db.store.leadContacts.length).toBeGreaterThanOrEqual(3);
    expect(db.store.aiQualifications.size).toBe(2);
    expect(db.store.leadScores.size).toBe(2);

    for (const qualification of db.store.aiQualifications.values()) {
      expect(qualification.outreachLanguage).toBe('bn');
      expect(qualification.evidenceHash).toHaveLength(64);
    }
    for (const score of db.store.leadScores.values()) {
      expect(score.totalScore).toBeGreaterThanOrEqual(65);
    }

    const jobRun = db.store.jobRuns.get(
      `${searchJob.id}::${deterministicJobId}`
    );
    expect(jobRun).toBeDefined();
    expect(jobRun?.status).toBe(JobStatus.COMPLETED);
    expect(jobRun?.attempts).toBe(1);
    expect(jobRun?.finishedAt).toBeInstanceOf(Date);

    await runtime.shutdown('SIGTERM');
  });

  it('deduplicates identical discovery job IDs and tracks failed attempts + retry runs separately', async () => {
    const db = createInMemoryPrismaStore();
    const searchJob = db.seedSearchJob({
      id: 'sj-retry-1',
      leadLimit: 2,
    });

    let shouldFail = true;
    const runtime = await startWorkerDaemon({
      database: db.prisma,
      enableBrowserInspection: false,
      discovery: {
        client: db.prisma,
        websiteChecker: createStubWebsiteChecker(),
        env: MOCK_ENV,
        discoveryProvider: {
          name: 'FLAKY_MOCK',
          async search(input) {
            if (shouldFail) {
              throw new Error('Upstream provider rate limited');
            }
            const { MockDiscoveryProvider } = await import('@dokanmela/core');
            return new MockDiscoveryProvider().search(input);
          },
        },
      },
    });

    const firstJobId = buildDiscoveryJobId(searchJob.id);
    const firstDispatchPromise = runtime.queues.discoveryQueue.add(
      'discover-businesses',
      { searchJobId: searchJob.id, bullmqJobId: firstJobId },
      { jobId: toBullMqSafeJobId(firstJobId) }
    );
    await expect(firstDispatchPromise).rejects.toThrow(
      'Upstream provider rate limited'
    );

    const failedJob = db.store.searchJobs.get(searchJob.id)!;
    expect(failedJob.status).toBe(JobStatus.FAILED);
    expect(failedJob.stage).toBe(JobStage.DISCOVERING);
    expect(failedJob.errorMessage).toContain('Upstream provider rate limited');

    const failedRun = db.store.jobRuns.get(`${searchJob.id}::${firstJobId}`);
    expect(failedRun?.status).toBe(JobStatus.FAILED);
    expect(failedRun?.errorStack).toBeTruthy();

    // Duplicate enqueue of the same jobId is deduplicated by BullMQ without re-executing
    const duplicate = await runtime.queues.discoveryQueue.add(
      'discover-businesses',
      { searchJobId: searchJob.id, bullmqJobId: firstJobId },
      { jobId: toBullMqSafeJobId(firstJobId) }
    );
    expect(duplicate.deduplicated).toBe(true);

    // Retry with runNumber=2 produces a distinct deterministic ID and succeeds
    shouldFail = false;
    const retryJobId = buildDiscoveryJobId(searchJob.id, 2);
    expect(retryJobId).toBe('discover:sj-retry-1:run-2');

    const retried = await runtime.queues.discoveryQueue.add(
      'discover-businesses',
      { searchJobId: searchJob.id, bullmqJobId: retryJobId },
      { jobId: toBullMqSafeJobId(retryJobId) }
    );

    expect(retried.deduplicated).toBe(false);
    expect(retried.id).toBe('discover-sj-retry-1-run-2');

    const recoveredJob = db.store.searchJobs.get(searchJob.id)!;
    expect(recoveredJob.status).toBe(JobStatus.COMPLETED);
    expect(recoveredJob.stage).toBe(JobStage.DONE);
    expect(recoveredJob.errorMessage).toBeNull();

    const retryRun = db.store.jobRuns.get(`${searchJob.id}::${retryJobId}`);
    expect(retryRun?.status).toBe(JobStatus.COMPLETED);
    expect(db.store.jobRuns.size).toBe(2);

    await runtime.shutdown('SIGTERM');
  });

  it('runs verification -> qualification -> scoring across queues and skips unchanged evidence', async () => {
    const db = createInMemoryPrismaStore();
    const searchJob = db.seedSearchJob({ id: 'sj-cross-1' });

    const createdLead = (await db.prisma.lead.create({
      data: {
        businessName: 'Parkview Craft House',
        normalizedName: 'parkview craft house',
        category: 'Handicrafts',
        location: 'Banani, Dhaka',
        city: 'Dhaka',
        facebookUrl: 'https://facebook.com/parkviewcraft',
        hasActiveFacebook: true,
        websiteUrl: 'https://parked-craft.example',
        normalizedDomain: 'parked-craft.example',
        websiteStatus: WebsiteStatus.UNKNOWN,
        normalizedPhone: '+8801711223344',
        firstDiscoveredByJobId: searchJob.id,
      },
    })) as StoredLead;

    await db.prisma.searchJobLead.upsert({
      where: {
        searchJobId_leadId: {
          searchJobId: searchJob.id,
          leadId: createdLead.id,
        },
      },
      create: {
        searchJobId: searchJob.id,
        leadId: createdLead.id,
        isNew: true,
        discoveredAt: NOW,
      },
      update: {},
    });

    await db.prisma.leadSource.create({
      data: {
        leadId: createdLead.id,
        provider: 'META_GRAPH',
        externalId: 'fb-parkview-1',
        sourceUrl: 'https://facebook.com/parkviewcraft',
        metadata: {
          about:
            'Handcrafted Nakshi Kantha & pottery product collection with cash on delivery inbox order',
          email: 'orders@parkviewcraft.test',
        },
        collectedAt: NOW,
      },
    });

    await db.prisma.leadContact.upsert({
      where: {
        leadId_type_value: {
          leadId: createdLead.id,
          type: ContactType.EMAIL,
          value: 'orders@parkviewcraft.test',
        },
      },
      create: {
        leadId: createdLead.id,
        type: ContactType.EMAIL,
        value: 'orders@parkviewcraft.test',
        sourceUrl: 'https://facebook.com/parkviewcraft',
        verificationStatus: VerificationStatus.VERIFIED,
        extractedAt: NOW,
      },
      update: {},
    });

    const qualificationService = new AiLeadQualificationService({
      client: db.prisma,
      env: MOCK_ENV,
    });
    const scoringService = new ScoringService(db.prisma);

    const runtime = await startWorkerDaemon({
      database: db.prisma,
      enableBrowserInspection: false,
      verification: {
        client: db.prisma,
        websiteChecker: createStubWebsiteChecker(),
      },
      qualification: {
        client: db.prisma,
        qualificationService,
        scoringService,
      },
    });

    // Step 1: Dispatch website verification job (parked domain -> NO_WEBSITE_FOUND)
    const verifyJobId = buildVerificationJobId(createdLead.id, NOW);
    const verifyQueued = await runtime.queues.verificationQueue.add(
      'verify-website',
      {
        leadId: createdLead.id,
        searchJobId: searchJob.id,
        bullmqJobId: verifyJobId,
      },
      { jobId: toBullMqSafeJobId(verifyJobId) }
    );

    expect(verifyQueued.result).toMatchObject({
      leadId: createdLead.id,
      websiteStatus: WebsiteStatus.NO_WEBSITE_FOUND,
      reason: 'PARKED_DOMAIN',
      evidenceRecorded: true,
    });
    expect(db.store.leads.get(createdLead.id)?.websiteStatus).toBe(
      WebsiteStatus.NO_WEBSITE_FOUND
    );
    expect(
      db.store.jobRuns.get(`${searchJob.id}::${verifyJobId}`)?.status
    ).toBe(JobStatus.COMPLETED);

    // Step 2: Dispatch qualification job (produces Bengali pitch + 100/100 score + ActivityLog)
    const qualifyJobId = buildQualificationJobId(createdLead.id);
    const firstQualify = await runtime.queues.qualificationQueue.add(
      'qualify-lead',
      {
        leadId: createdLead.id,
        requestedBy: 'user-1',
        searchJobId: searchJob.id,
        bullmqJobId: qualifyJobId,
      },
      { jobId: toBullMqSafeJobId(qualifyJobId) }
    );

    expect(firstQualify.result).toMatchObject({
      leadId: createdLead.id,
      skipped: false,
      totalScore: 100,
      outreachLanguage: 'bn',
    });
    expect(db.store.activityLogs).toHaveLength(1);
    expect(db.store.activityLogs[0]?.action).toBe('LEAD_QUALIFIED');

    // Step 3: Re-dispatch with unchanged evidence (new run ID) -> skipped without new ActivityLog
    const qualifyRun2Id = buildQualificationJobId(createdLead.id, 2);
    const skippedQualify = await runtime.queues.qualificationQueue.add(
      'qualify-lead',
      {
        leadId: createdLead.id,
        requestedBy: 'user-1',
        searchJobId: searchJob.id,
        bullmqJobId: qualifyRun2Id,
      },
      { jobId: toBullMqSafeJobId(qualifyRun2Id) }
    );

    expect(skippedQualify.result).toMatchObject({
      leadId: createdLead.id,
      skipped: true,
      totalScore: 100,
      outreachLanguage: 'bn',
    });
    expect(db.store.activityLogs).toHaveLength(1);

    // Step 4: Force re-qualification in English
    const qualifyRun3Id = buildQualificationJobId(createdLead.id, 3);
    const forcedQualify = await runtime.queues.qualificationQueue.add(
      'qualify-lead',
      {
        leadId: createdLead.id,
        outreachLanguage: 'en',
        force: true,
        requestedBy: 'user-1',
        searchJobId: searchJob.id,
        bullmqJobId: qualifyRun3Id,
      },
      { jobId: toBullMqSafeJobId(qualifyRun3Id) }
    );

    expect(forcedQualify.result).toMatchObject({
      leadId: createdLead.id,
      skipped: false,
      outreachLanguage: 'en',
    });
    expect(db.store.activityLogs).toHaveLength(2);

    await runtime.shutdown('SIGTERM');
  });

  it('gates the browser-inspect worker behind enableBrowserInspection and shuts down cleanly', async () => {
    const db = createInMemoryPrismaStore();

    const leanRuntime = await startWorkerDaemon({
      database: db.prisma,
      enableBrowserInspection: false,
    });
    expect(leanRuntime.workers.map(w => w.name)).toEqual([
      'discovery-queue',
      'verification-queue',
      'qualification-queue',
      'export-queue',
    ]);
    await leanRuntime.shutdown('SIGTERM');

    expect(db.prisma.$disconnect).toHaveBeenCalledTimes(1);
    db.prisma.$disconnect.mockClear();
    broker.reset();

    const searchJob = db.seedSearchJob({ id: 'sj-browser-1' });
    const lead = (await db.prisma.lead.create({
      data: {
        businessName: 'Jamuna Leather Studio',
        normalizedName: 'jamuna leather studio',
        category: 'Footwear',
        location: 'Uttara, Dhaka',
        city: 'Dhaka',
        facebookUrl: 'https://facebook.com/jamunaleather',
        hasActiveFacebook: true,
        firstDiscoveredByJobId: searchJob.id,
      },
    })) as StoredLead;

    await db.prisma.searchJobLead.upsert({
      where: {
        searchJobId_leadId: { searchJobId: searchJob.id, leadId: lead.id },
      },
      create: {
        searchJobId: searchJob.id,
        leadId: lead.id,
        isNew: true,
        discoveredAt: NOW,
      },
      update: {},
    });

    const browserRuntime = await startWorkerDaemon({
      database: db.prisma,
      enableBrowserInspection: true,
      browserInspect: {
        client: db.prisma,
        enabled: true,
        ssrfGuard: { assertSafeUrl: vi.fn(async () => []) },
        inspector: {
          capture: vi.fn(async url => ({
            requestedUrl: url,
            finalUrl: url,
            httpStatus: 200,
            title: 'Jamuna Leather Studio',
            metaDescription: 'Handmade leather bags and shoes in Dhaka',
            initialHtml: '<html><body><div id="app"></div></body></html>',
            renderedHtml:
              '<html><body><h1>Jamuna Leather Studio</h1><p>Call 01755667788 or email hello@jamunaleather.test</p></body></html>',
            renderedText:
              'Jamuna Leather Studio — Premium leather bags, wallets, and handcrafted footwear collection available across Dhaka and Bangladesh. Browse our new arrivals, order online, or call 01755667788 or email hello@jamunaleather.test for wholesale and retail orders.',
          })),
        },
      },
    });

    expect(browserRuntime.workers.map(w => w.name)).toEqual([
      'discovery-queue',
      'verification-queue',
      'qualification-queue',
      'export-queue',
      'browser-inspect-queue',
    ]);

    const browserJobId = buildBrowserInspectJobId(lead.id, NOW);
    const inspected = await browserRuntime.queues.browserInspectQueue.add(
      'browser-inspect',
      {
        leadId: lead.id,
        target: 'facebook',
        searchJobId: searchJob.id,
        bullmqJobId: browserJobId,
      },
      { jobId: toBullMqSafeJobId(browserJobId) }
    );

    expect(inspected.result).toMatchObject({
      leadId: lead.id,
      businessNameMentioned: true,
      likelyJavaScriptRendered: true,
      evidenceRecorded: true,
    });
    expect(
      db.store.leadSources.some(s => s.provider === 'BROWSER_INSPECTION')
    ).toBe(true);

    await browserRuntime.shutdown('SIGTERM');

    for (const worker of browserRuntime.workers) {
      expect(worker.pause).toHaveBeenCalledWith(true);
      expect(worker.close).toHaveBeenCalledTimes(1);
    }
    for (const queue of browserRuntime.queues.all) {
      expect(queue.close).toHaveBeenCalledTimes(1);
    }
    expect(broker.redisQuit).toHaveBeenCalledTimes(1);
    expect(db.prisma.$disconnect).toHaveBeenCalledTimes(1);
  });
});
