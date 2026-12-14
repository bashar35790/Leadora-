import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import {
  AiLeadQualificationService,
  ContactExtractorService,
  ContactVerificationService,
  DiscoveryIngestionService,
  ExportHistoryService,
  MOCK_DISCOVERY_SEEDS,
  MockDiscoveryProvider,
  ScoringService,
  SheetsExportService,
  WebsiteCheckerService,
  type SafeHttpProbeResult,
  type WebsiteProbe,
} from '@dokanmela/core';
import { prisma } from '@dokanmela/db';
import {
  ContactType,
  JobStage,
  JobStatus,
  Role,
  VerificationStatus,
  WebsiteStatus,
} from '@dokanmela/shared';
import { createApp } from '../src/server.js';
import {
  AUTH_COOKIE_NAME,
  signAuthToken,
} from '../src/services/auth.service.js';

/**
 * The BullMQ publishers are the only external edge this test stubs: the point
 * of the suite is to prove the database-facing pipeline runs end to end, not
 * to re-test Redis. Everything else (controllers, Prisma models, core
 * services) is the real implementation.
 */
vi.mock('../src/queues/index.js', async importOriginal => {
  const actual =
    await importOriginal<typeof import('../src/queues/index.js')>();

  return {
    ...actual,
    enqueueDiscoveryJob: vi.fn(
      async (payload: { searchJobId: string; bullmqJobId?: string }) => {
        const deterministicJobId =
          payload.bullmqJobId ??
          actual.buildDiscoveryDeterministicJobId(payload.searchJobId);

        return {
          jobId: deterministicJobId.replace(/:/g, '-'),
          deterministicJobId,
          status: 'QUEUED' as const,
        };
      }
    ),
    enqueueExportJob: vi.fn(async (payload: { exportHistoryId: string }) => {
      const deterministicJobId = actual.buildExportDeterministicJobId(
        payload.exportHistoryId
      );

      return {
        jobId: deterministicJobId.replace(/:/g, '-'),
        deterministicJobId,
        status: 'QUEUED' as const,
      };
    }),
  };
});

const databaseReady = process.env.__TEST_DATABASE_READY === 'true';

const MEMBER_ID = 'e2e00000-0000-4000-8000-000000000001';
const MEMBER_EMAIL = 'e2e-pipeline@dokanmela.local';

const MOCK_FACEBOOK_URLS = MOCK_DISCOVERY_SEEDS.map(
  seed => seed.facebookUrl
).filter((url): url is string => Boolean(url));

/** Brands whose website the stubbed probe treats as a verified independent site. */
const BRANDED_HOST = 'aparajitawear.com';

const SEARCH_CRITERIA = {
  category: 'Clothing',
  location: 'Dhaka',
  keywords: ['boutique'],
  leadLimit: 5,
  // Every mock seed except Aparajita Wear has no candidate website, so exactly
  // one discovered lead is filtered out and four reach qualification.
  noWebsiteOnly: true,
  requireFacebook: true,
  includeUnknownWebsite: false,
} as const;

function memberCookie(): string {
  const token = signAuthToken({
    id: MEMBER_ID,
    email: MEMBER_EMAIL,
    name: 'E2E Member',
    role: Role.MEMBER,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

function probeResult(
  url: string,
  overrides: Partial<SafeHttpProbeResult> = {}
): SafeHttpProbeResult {
  return {
    requestedUrl: url,
    finalUrl: url,
    method: 'GET',
    outcome: 'OK',
    status: 200,
    ok: true,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    contentType: 'text/html; charset=utf-8',
    body: '<html><head><title>Aparajita Wear</title></head><body>Women fashion boutique in Gulshan, Dhaka.</body></html>',
    truncated: false,
    bytesRead: 128,
    redirects: 0,
    redirectChain: [],
    timedOut: false,
    durationMs: 12,
    error: null,
    ...overrides,
  };
}

/**
 * Offline stand-in for `SafeHttpService`. Only Aparajita Wear has a candidate
 * URL in the mock dataset, so a branded 200 response for that host is enough to
 * exercise the identity-verification branch without touching the network.
 */
function createStubProbe(): WebsiteProbe {
  return {
    probe: async (input: string | URL) => {
      const url = typeof input === 'string' ? input : input.toString();

      if (url.includes(BRANDED_HOST)) {
        return probeResult(url);
      }

      return probeResult(url, {
        status: 404,
        ok: false,
        body: 'Not Found',
        contentType: 'text/plain',
      });
    },
  };
}

function collectMetadataEvidence(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== 'object') {
    return [];
  }

  const skipped = new Set([
    'id',
    'externalId',
    'placeId',
    'provider',
    'sourceUrl',
  ]);
  const lines: string[] = [];

  for (const [key, value] of Object.entries(
    metadata as Record<string, unknown>
  )) {
    if (skipped.has(key)) {
      continue;
    }
    if (typeof value === 'string' && value.trim()) {
      lines.push(value.trim());
    }
  }

  return lines;
}

interface PipelineRunResult {
  totalFound: number;
  qualifiedCount: number;
  leadIds: string[];
}

/**
 * Drives the same stage sequence as `apps/worker/src/processors/discovery.processor.ts`.
 *
 * The processor itself lives in the worker app, and apps never import from each
 * other, so the API-level end-to-end test replays its orchestration with the
 * production core services against a real PostgreSQL database.
 */
async function runDiscoveryPipeline(
  searchJobId: string
): Promise<PipelineRunResult> {
  const now = new Date();
  const searchJob = await prisma.searchJob.findUniqueOrThrow({
    where: { id: searchJobId },
  });

  const provider = new MockDiscoveryProvider();
  const ingestion = new DiscoveryIngestionService(prisma);
  const websiteChecker = new WebsiteCheckerService({ http: createStubProbe() });
  const extractor = new ContactExtractorService();
  const verifier = new ContactVerificationService(prisma);
  const qualification = new AiLeadQualificationService({
    client: prisma,
    env: { ...process.env, USE_MOCK_PROVIDERS: 'true' },
  });
  const scoring = new ScoringService(prisma);

  const advance = (stage: JobStage, progress: number) =>
    prisma.searchJob.update({
      where: { id: searchJobId },
      data: { status: JobStatus.ACTIVE, stage, progress },
    });

  // Stage 1: discovery + ingestion
  await advance(JobStage.DISCOVERING, 10);
  const discovered = await provider.search({
    category: searchJob.category,
    location: searchJob.location,
    keywords: searchJob.keywords,
    limit: searchJob.leadLimit,
  });
  const summary = await ingestion.ingest({
    searchJobId,
    provider: discovered.provider,
    businesses: discovered.businesses,
    now,
  });

  // Stage 2: website verification
  await advance(JobStage.VERIFYING, 45);
  const websiteStatusByLeadId = new Map<string, WebsiteStatus>();

  for (const { lead } of summary.results) {
    const check = await websiteChecker.check({
      businessName: lead.businessName,
      candidateUrl: lead.websiteUrl,
      now,
    });

    websiteStatusByLeadId.set(lead.id, check.status as WebsiteStatus);

    await prisma.lead.update({
      where: { id: lead.id },
      data: {
        websiteStatus: check.status,
        websiteCheckedAt: check.checkedAt,
        websiteUrl: check.websiteUrl,
        normalizedDomain: check.normalizedDomain,
      },
    });

    await prisma.leadSource.create({
      data: {
        leadId: lead.id,
        provider: 'DIRECT_PROBE',
        sourceUrl: check.evidenceUrl ?? lead.websiteUrl,
        metadata: {
          status: check.status,
          reason: check.reason,
          evidenceSnippet: check.evidenceSnippet,
        },
        collectedAt: now,
      },
    });
  }

  // Stage 3: contact extraction
  await advance(JobStage.EXTRACTING, 65);

  for (const { lead } of summary.results) {
    const business = discovered.businesses.find(
      candidate => candidate.businessName === lead.businessName
    );
    const sourceUrl =
      lead.facebookUrl ??
      lead.websiteUrl ??
      'https://dokanmela.local/discovery';
    const evidenceText = collectMetadataEvidence(business?.metadata ?? null);

    const extracted = extractor.extract({
      sourceUrl,
      text: evidenceText.join('\n'),
      places: lead.normalizedPhone
        ? { internationalPhoneNumber: lead.normalizedPhone, sourceUrl }
        : undefined,
      now,
    });

    if (extracted.contacts.length === 0) {
      continue;
    }

    await verifier.recordContacts(
      extracted.contacts.map(contact => ({
        leadId: lead.id,
        type: contact.type,
        value: contact.value,
        sourceUrl: contact.sourceUrl,
        extractedAt: contact.extractedAt,
      }))
    );
  }

  // Stage 4: AI qualification + scoring
  await advance(JobStage.QUALIFYING, 80);
  let qualifiedCount = 0;

  for (const { lead } of summary.results) {
    const websiteStatus =
      websiteStatusByLeadId.get(lead.id) ??
      (lead.websiteStatus as WebsiteStatus);

    if (searchJob.noWebsiteOnly) {
      const allowed = searchJob.includeUnknownWebsite
        ? [WebsiteStatus.NO_WEBSITE_FOUND, WebsiteStatus.UNKNOWN]
        : [WebsiteStatus.NO_WEBSITE_FOUND];

      if (!allowed.includes(websiteStatus)) {
        continue;
      }
    }

    const contacts = await prisma.leadContact.findMany({
      where: { leadId: lead.id },
    });
    const sources = await prisma.leadSource.findMany({
      where: { leadId: lead.id },
    });

    const phoneContact =
      lead.normalizedPhone ??
      contacts.find(
        contact =>
          (contact.type === ContactType.PHONE ||
            contact.type === ContactType.WHATSAPP) &&
          contact.verificationStatus !== VerificationStatus.INVALID
      )?.value ??
      null;
    const emailContact =
      contacts.find(
        contact =>
          contact.type === ContactType.EMAIL &&
          contact.verificationStatus !== VerificationStatus.INVALID
      )?.value ?? null;

    const outcome = await qualification.qualifyLead({
      leadId: lead.id,
      lead: {
        businessName: lead.businessName,
        category: lead.category,
        location: lead.location,
        city: lead.city,
        facebookUrl: lead.facebookUrl,
        websiteUrl: lead.websiteUrl,
        facebookEvidence: sources
          .flatMap(source => collectMetadataEvidence(source.metadata))
          .join('\n'),
        websiteEvidence: '',
        contactPhone: phoneContact,
        contactEmail: emailContact,
      },
      outreachLanguage: 'en',
      now,
    });

    await scoring.scoreLead({
      leadId: lead.id,
      hasActiveFacebook: lead.hasActiveFacebook,
      websiteStatus,
      hasPublicPhone: Boolean(phoneContact),
      hasPublicEmail: Boolean(emailContact),
      aiQualification: {
        hasProductShowcase: outcome.qualification.hasProductShowcase,
        productEvidenceSnippet: outcome.qualification.productEvidenceSnippet,
        hasOnlineOrdering: outcome.qualification.hasOnlineOrdering,
        orderingEvidenceSnippet: outcome.qualification.orderingEvidenceSnippet,
      },
      now,
    });

    qualifiedCount += 1;
  }

  // Stage 5: done
  await prisma.searchJob.update({
    where: { id: searchJobId },
    data: {
      status: JobStatus.COMPLETED,
      stage: JobStage.DONE,
      progress: 100,
      totalFound: summary.processed,
      qualifiedCount,
      completedAt: new Date(),
    },
  });

  return {
    totalFound: summary.processed,
    qualifiedCount,
    leadIds: summary.results.map(result => result.lead.id),
  };
}

function createFakeSheetsApi(rowCount: number) {
  const append = vi.fn(async () => ({
    data: {
      updates: {
        updatedRows: rowCount,
        updatedRange: `'Leads'!A2:N${rowCount + 1}`,
      },
    },
  }));

  const api = {
    spreadsheets: {
      get: vi.fn(async () => ({
        data: {
          properties: { title: 'DokanMela E2E Sheet' },
          sheets: [{ properties: { title: 'Leads' } }],
        },
      })),
      batchUpdate: vi.fn(async () => ({ data: {} })),
      values: {
        get: vi.fn(async () => ({ data: { values: undefined } })),
        update: vi.fn(async () => ({ data: { updatedRows: 1 } })),
        append,
      },
    },
  };

  return { api, append };
}

async function cleanupArtifacts(): Promise<void> {
  await prisma.lead.deleteMany({
    where: { facebookUrl: { in: MOCK_FACEBOOK_URLS } },
  });
  await prisma.exportHistory.deleteMany({ where: { createdById: MEMBER_ID } });
  await prisma.searchJob.deleteMany({ where: { createdById: MEMBER_ID } });
  await prisma.activityLog.deleteMany({ where: { userId: MEMBER_ID } });
}

describe.runIf(databaseReady)(
  'Full lead discovery to export pipeline (PostgreSQL integration)',
  () => {
    const app = createApp();
    let searchJobId = '';
    let pipelineLeadIds: string[] = [];
    let qualifiedLeadIds: string[] = [];

    beforeAll(async () => {
      await prisma.user.upsert({
        where: { id: MEMBER_ID },
        update: {},
        create: {
          id: MEMBER_ID,
          email: MEMBER_EMAIL,
          passwordHash: 'not-used-by-token-auth',
          name: 'E2E Member',
          role: Role.MEMBER,
        },
      });

      await cleanupArtifacts();
    });

    afterAll(async () => {
      await cleanupArtifacts();
      await prisma.user.deleteMany({ where: { id: MEMBER_ID } });
      await prisma.$disconnect();
    });

    it('creates a search job, runs the discovery pipeline, and exposes qualified leads', async () => {
      const createResponse = await request(app)
        .post('/api/v1/discovery/search')
        .set('Cookie', memberCookie())
        .send(SEARCH_CRITERIA);

      expect(createResponse.status).toBe(202);
      expect(createResponse.body.success).toBe(true);

      const job = createResponse.body.data.job;
      searchJobId = job.id;

      expect(job).toMatchObject({
        category: SEARCH_CRITERIA.category,
        location: SEARCH_CRITERIA.location,
        status: JobStatus.PENDING,
        stage: JobStage.QUEUED,
        createdById: MEMBER_ID,
      });
      expect(createResponse.body.data.enqueued).toEqual({
        jobId: `discover-${searchJobId}`,
        status: 'QUEUED',
      });

      const pendingRun = await prisma.jobRun.findUnique({
        where: {
          searchJobId_bullmqJobId: {
            searchJobId,
            bullmqJobId: `discover:${searchJobId}`,
          },
        },
      });
      expect(pendingRun?.status).toBe(JobStatus.PENDING);

      const result = await runDiscoveryPipeline(searchJobId);
      pipelineLeadIds = result.leadIds;
      expect(result.totalFound).toBe(5);
      expect(result.qualifiedCount).toBe(4);

      // The job progress endpoint reflects the completed pipeline.
      const jobResponse = await request(app)
        .get(`/api/v1/discovery/jobs/${searchJobId}`)
        .set('Cookie', memberCookie());

      expect(jobResponse.status).toBe(200);
      expect(jobResponse.body.data.job).toMatchObject({
        status: JobStatus.COMPLETED,
        stage: JobStage.DONE,
        progress: 100,
        totalFound: 5,
        qualifiedCount: 4,
      });

      // The leads list returns the four no-website leads at 65 points each:
      // active Facebook (20) + no website (30) + public phone (15).
      const leadsResponse = await request(app)
        .get('/api/v1/leads?limit=100&minScore=60')
        .set('Cookie', memberCookie());

      expect(leadsResponse.status).toBe(200);
      const pipelineLeads = (
        leadsResponse.body.data.leads as Array<{
          id: string;
          totalScore: number;
          websiteStatus: string;
        }>
      ).filter(lead => pipelineLeadIds.includes(lead.id));

      expect(pipelineLeads).toHaveLength(4);
      for (const lead of pipelineLeads) {
        expect(lead.totalScore).toBe(65);
        expect(lead.websiteStatus).toBe(WebsiteStatus.NO_WEBSITE_FOUND);
      }

      qualifiedLeadIds = pipelineLeads.map(lead => lead.id);

      // The lead detail endpoint exposes the full evidence chain produced by
      // the pipeline: contacts, sources, AI qualification, and score breakdown.
      const detailResponse = await request(app)
        .get(`/api/v1/leads/${qualifiedLeadIds[0]}`)
        .set('Cookie', memberCookie());

      expect(detailResponse.status).toBe(200);
      const detail = detailResponse.body.data.lead;

      expect(detail.contacts.length).toBeGreaterThan(0);
      expect(
        detail.contacts.some(
          (contact: { type: string }) =>
            contact.type === ContactType.PHONE ||
            contact.type === ContactType.WHATSAPP
        )
      ).toBe(true);
      expect(detail.sources.length).toBeGreaterThanOrEqual(2);
      expect(detail.aiQualification).not.toBeNull();
      expect(detail.aiQualification.businessSummary).toContain(
        detail.businessName
      );
      expect(detail.scoreBreakdown.totalScore).toBe(65);
      expect(detail.scoreBreakdown.activeFacebookScore).toBe(20);
      expect(detail.scoreBreakdown.noWebsiteScore).toBe(30);
      expect(detail.scoreBreakdown.phoneAvailableScore).toBe(15);
    });

    it('deduplicates a repeated pipeline run without creating new leads', async () => {
      const before = await prisma.lead.count({
        where: { id: { in: pipelineLeadIds } },
      });

      const result = await runDiscoveryPipeline(searchJobId);

      expect(result.leadIds).toEqual(pipelineLeadIds);

      const after = await prisma.lead.count({
        where: { id: { in: pipelineLeadIds } },
      });
      expect(after).toBe(before);

      const linkedLeads = await prisma.searchJobLead.count({
        where: { searchJobId },
      });
      expect(linkedLeads).toBe(5);
    });

    it('exports the pipeline output to CSV and appends it to Google Sheets', async () => {
      const csvResponse = await request(app)
        .get(`/api/v1/leads/export/csv?leadIds=${qualifiedLeadIds.join(',')}`)
        .set('Cookie', memberCookie());

      expect(csvResponse.status).toBe(200);
      expect(csvResponse.headers['content-type']).toContain('text/csv');

      const lines = csvResponse.text.trimEnd().split('\r\n');
      expect(lines).toHaveLength(qualifiedLeadIds.length + 1);
      expect(lines[0]).toContain('Business Name');
      expect(lines[0]).toContain('Lead Score');
      // Phone numbers are quoted with a leading apostrophe so spreadsheets keep
      // them as literal text instead of evaluating the leading plus sign.
      expect(csvResponse.text).toContain(`'+88`);
      expect(csvResponse.text).toContain(',65,');

      const sheetsResponse = await request(app)
        .post('/api/v1/leads/export/sheets')
        .set('Cookie', memberCookie())
        .send({
          spreadsheetId: 'e2e-spreadsheet',
          sheetName: 'Leads',
          leadIds: qualifiedLeadIds,
        });

      expect(sheetsResponse.status).toBe(202);
      const { exportHistoryId, jobId, totalLeads } = sheetsResponse.body.data;
      expect(totalLeads).toBe(qualifiedLeadIds.length);
      expect(jobId).toBe(`export-${exportHistoryId}`);

      const pendingExport = await prisma.exportHistory.findUniqueOrThrow({
        where: { id: exportHistoryId },
      });
      expect(pendingExport).toMatchObject({
        spreadsheetId: 'e2e-spreadsheet',
        sheetName: 'Leads',
        totalExported: 0,
        createdById: MEMBER_ID,
      });

      // Replays the worker's export step against the persisted history record.
      const exportableLeads = await prisma.lead.findMany({
        where: { id: { in: qualifiedLeadIds } },
        include: { contacts: true, sources: true },
      });
      const { api, append } = createFakeSheetsApi(exportableLeads.length);
      const sheetsService = new SheetsExportService({
        sheetsApi: api as never,
        env: { ...process.env, USE_MOCK_PROVIDERS: 'false' },
      });
      const exportHistoryService = new ExportHistoryService(prisma);

      const exportResult =
        await exportHistoryService.executeTrackedSheetsExport({
          exportId: exportHistoryId,
          spreadsheetId: 'e2e-spreadsheet',
          sheetName: 'Leads',
          createdById: MEMBER_ID,
          leads: exportableLeads,
          sheetsService,
          skipDuplicates: true,
        });

      expect(exportResult.totalExported).toBe(qualifiedLeadIds.length);
      expect(exportResult.skippedLeadIds).toEqual([]);
      expect(append).toHaveBeenCalledTimes(1);

      const appendedValues = append.mock.calls[0][0] as {
        requestBody: { values: unknown[][] };
      };
      expect(appendedValues.requestBody.values).toHaveLength(
        qualifiedLeadIds.length
      );
      expect(appendedValues.requestBody.values[0]).toHaveLength(14);

      const completedHistory = await prisma.exportHistory.findUniqueOrThrow({
        where: { id: exportHistoryId },
        include: { exportedLeads: true },
      });
      expect(completedHistory.totalExported).toBe(qualifiedLeadIds.length);
      expect(completedHistory.exportedLeads).toHaveLength(
        qualifiedLeadIds.length
      );

      // A second export of the same leads is a no-op thanks to the persisted
      // `ExportLeadItem` rows.
      const repeatResponse = await request(app)
        .post('/api/v1/leads/export/sheets')
        .set('Cookie', memberCookie())
        .send({
          spreadsheetId: 'e2e-spreadsheet',
          sheetName: 'Leads',
          leadIds: qualifiedLeadIds,
        });

      expect(repeatResponse.status).toBe(202);

      const { api: repeatApi, append: repeatAppend } = createFakeSheetsApi(0);
      const repeatSheetsService = new SheetsExportService({
        sheetsApi: repeatApi as never,
        env: { ...process.env, USE_MOCK_PROVIDERS: 'false' },
      });

      const repeatResult =
        await exportHistoryService.executeTrackedSheetsExport({
          exportId: repeatResponse.body.data.exportHistoryId,
          spreadsheetId: 'e2e-spreadsheet',
          sheetName: 'Leads',
          createdById: MEMBER_ID,
          leads: exportableLeads,
          sheetsService: repeatSheetsService,
          skipDuplicates: true,
        });

      expect(repeatResult.totalExported).toBe(0);
      expect(repeatResult.skippedLeadIds).toHaveLength(qualifiedLeadIds.length);
      expect(repeatAppend).not.toHaveBeenCalled();

      const repeatHistory = await prisma.exportHistory.findUniqueOrThrow({
        where: { id: repeatResponse.body.data.exportHistoryId },
      });
      expect(repeatHistory.totalExported).toBe(0);
    });
  }
);
