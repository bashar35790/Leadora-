import {
  AiLeadQualificationService,
  ContactExtractorService,
  ContactVerificationService,
  DiscoveryIngestionService,
  GooglePlacesProvider,
  MockDiscoveryProvider,
  ScoringService,
  WebsiteCheckerService,
  canonicalizeFacebookUrl,
  createProviderFactory,
  hasGooglePlacesApiKey,
  providerEnvironmentFromProcessEnv,
  type DiscoveryProvider,
  type OutreachLanguage,
  type WebsiteCheckResult,
} from '@dokanmela/core';
import {
  ContactType,
  JobStage,
  JobStatus,
  JobType,
  Prisma,
  VerificationStatus,
  WebsiteStatus,
  prisma as defaultPrisma,
  type Lead,
  type PrismaClient,
  type SearchJob,
} from '@dokanmela/db';
import { WebsiteStatus as SharedWebsiteStatus } from '@dokanmela/shared';
import { Worker, type ConnectionOptions, type Job } from 'bullmq';
import { WORKER_QUEUES } from '../queues/index.js';
import { JobRunService } from '../services/job-run.service.js';
import { buildDiscoveryJobId } from '../utils/job-id.js';

export interface DiscoveryJobPayload {
  searchJobId: string;
  bullmqJobId?: string;
}

export interface DiscoveryProcessorResult {
  searchJobId: string;
  provider: string;
  totalFound: number;
  qualifiedCount: number;
  stage: JobStage;
}

export interface DiscoveryProcessorDependencies {
  client?: PrismaClient;
  discoveryProvider?: DiscoveryProvider;
  ingestionService?: DiscoveryIngestionService;
  websiteChecker?: Pick<WebsiteCheckerService, 'check'>;
  contactExtractor?: ContactExtractorService;
  contactVerifier?: ContactVerificationService;
  qualificationService?: AiLeadQualificationService;
  scoringService?: ScoringService;
  jobRunService?: JobRunService;
  env?: NodeJS.ProcessEnv;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002'
  );
}

/**
 * `WebsiteCheckerService` returns the shared domain enum while the Prisma
 * client persists its own generated enum. Their values are identical, so the
 * boundary conversion keeps `ScoringService` (which accepts the shared enum)
 * type-safe.
 */
function toSharedWebsiteStatus(status: WebsiteStatus): SharedWebsiteStatus {
  switch (status) {
    case WebsiteStatus.HAS_WEBSITE:
      return SharedWebsiteStatus.HAS_WEBSITE;
    case WebsiteStatus.NO_WEBSITE_FOUND:
      return SharedWebsiteStatus.NO_WEBSITE_FOUND;
    case WebsiteStatus.UNKNOWN:
      return SharedWebsiteStatus.UNKNOWN;
    default:
      return SharedWebsiteStatus.UNKNOWN;
  }
}

function resolveDefaultDiscoveryProvider(
  env: NodeJS.ProcessEnv
): DiscoveryProvider {
  const providerEnv = providerEnvironmentFromProcessEnv(env);
  const factory = createProviderFactory(
    {
      discovery: {
        createMock: () => new MockDiscoveryProvider(),
        createReal: () =>
          new GooglePlacesProvider({
            apiKey: providerEnv.googlePlacesApiKey ?? '',
          }),
        isRealConfigured: hasGooglePlacesApiKey,
      },
    },
    providerEnv
  );

  return factory.createDiscoveryProvider();
}

function collectMetadataEvidenceStrings(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== 'object') {
    return [];
  }

  const lines: string[] = [];
  for (const [key, value] of Object.entries(
    metadata as Record<string, unknown>
  )) {
    if (
      ['id', 'externalId', 'placeId', 'provider', 'sourceUrl'].includes(key)
    ) {
      continue;
    }
    if (typeof value === 'string' && value.trim()) {
      lines.push(value.trim());
    }
  }
  return lines;
}

export class DiscoveryProcessor {
  private readonly client: PrismaClient;
  private readonly discoveryProvider: DiscoveryProvider;
  private readonly ingestionService: DiscoveryIngestionService;
  private readonly websiteChecker: Pick<WebsiteCheckerService, 'check'>;
  private readonly contactExtractor: ContactExtractorService;
  private readonly contactVerifier: ContactVerificationService;
  private readonly qualificationService: AiLeadQualificationService;
  private readonly scoringService: ScoringService;
  private readonly jobRunService: JobRunService;

  constructor(deps: DiscoveryProcessorDependencies = {}) {
    const env = deps.env ?? process.env;
    this.client = deps.client ?? defaultPrisma;
    this.discoveryProvider =
      deps.discoveryProvider ?? resolveDefaultDiscoveryProvider(env);
    this.ingestionService =
      deps.ingestionService ?? new DiscoveryIngestionService(this.client);
    this.websiteChecker = deps.websiteChecker ?? new WebsiteCheckerService();
    this.contactExtractor =
      deps.contactExtractor ?? new ContactExtractorService();
    this.contactVerifier =
      deps.contactVerifier ?? new ContactVerificationService(this.client);
    this.qualificationService =
      deps.qualificationService ??
      new AiLeadQualificationService({ client: this.client, env });
    this.scoringService =
      deps.scoringService ?? new ScoringService(this.client);
    this.jobRunService = deps.jobRunService ?? new JobRunService(this.client);
  }

  async process(
    payload: DiscoveryJobPayload,
    context: {
      attemptNumber?: number;
      reportProgress?: (progress: number) => Promise<void> | void;
      now?: Date;
    } = {}
  ): Promise<DiscoveryProcessorResult> {
    const searchJobId = payload.searchJobId?.trim();
    if (!searchJobId) {
      throw new Error('searchJobId is required to process discovery job');
    }

    const searchJob = await this.client.searchJob.findUnique({
      where: { id: searchJobId },
    });

    if (!searchJob) {
      throw new Error(`SearchJob not found: ${searchJobId}`);
    }

    const bullmqJobId =
      payload.bullmqJobId?.trim() || buildDiscoveryJobId(searchJobId);
    const now = context.now ?? new Date();
    let currentStage: JobStage = JobStage.DISCOVERING;

    const updateProgress = async (
      stage: JobStage,
      progress: number,
      extraData: Record<string, unknown> = {}
    ) => {
      currentStage = stage;
      await this.client.searchJob.update({
        where: { id: searchJobId },
        data: {
          status: JobStatus.ACTIVE,
          stage,
          progress,
          errorMessage: null,
          ...extraData,
        },
      });
      await context.reportProgress?.(progress);
    };

    await this.jobRunService.markStarted({
      searchJobId,
      jobType: JobType.DISCOVER_BUSINESSES,
      bullmqJobId,
      attemptNumber: context.attemptNumber,
      now,
    });

    try {
      // Stage 1: DISCOVERING
      await updateProgress(JobStage.DISCOVERING, 10, { startedAt: now });

      const discoveryResult = await this.discoveryProvider.search({
        category: searchJob.category,
        location: searchJob.location,
        keywords: searchJob.keywords,
        limit: searchJob.leadLimit,
      });

      const ingestionSummary = await this.ingestionService.ingest({
        searchJobId,
        provider: discoveryResult.provider,
        businesses: discoveryResult.businesses,
        now,
      });

      await updateProgress(JobStage.DISCOVERING, 35, {
        totalFound: ingestionSummary.processed,
      });

      // Stage 2: VERIFYING
      await updateProgress(JobStage.VERIFYING, 45);

      const leads = ingestionSummary.results.map(item => item.lead);
      const verifyResults = new Map<string, WebsiteCheckResult>();

      for (const lead of leads) {
        const result = await this.verifyLeadWebsite(lead, now);
        verifyResults.set(lead.id, result);
      }

      await updateProgress(JobStage.VERIFYING, 60);

      // Stage 3: EXTRACTING
      await updateProgress(JobStage.EXTRACTING, 65);

      for (const item of ingestionSummary.results) {
        await this.extractContactsForLead(
          item.lead,
          discoveryResult.businesses.find(
            b =>
              b.businessName === item.lead.businessName ||
              (b.facebookUrl &&
                canonicalizeFacebookUrl(b.facebookUrl) ===
                  item.lead.facebookUrl)
          )?.metadata ?? null,
          now
        );
      }

      await updateProgress(JobStage.EXTRACTING, 75);

      // Stage 4: QUALIFYING
      await updateProgress(JobStage.QUALIFYING, 80);

      const outreachLanguage = await this.resolveDefaultOutreachLanguage();
      let qualifiedCount = 0;

      for (const item of ingestionSummary.results) {
        const verifiedStatus =
          (verifyResults.get(item.lead.id)?.status as
            WebsiteStatus | undefined) ??
          (item.lead.websiteStatus as WebsiteStatus);

        const eligible = await this.isEligibleForQualification(
          searchJob,
          item.lead,
          verifiedStatus
        );

        if (!eligible) {
          continue;
        }

        await this.qualifyAndScoreLead(
          item.lead,
          verifiedStatus,
          outreachLanguage,
          now
        );
        qualifiedCount += 1;
      }

      await updateProgress(JobStage.QUALIFYING, 95, { qualifiedCount });

      // Stage 5: DONE
      const completedAt = context.now ?? new Date();
      await this.client.searchJob.update({
        where: { id: searchJobId },
        data: {
          status: JobStatus.COMPLETED,
          stage: JobStage.DONE,
          progress: 100,
          totalFound: ingestionSummary.processed,
          qualifiedCount,
          completedAt,
          errorMessage: null,
        },
      });
      await context.reportProgress?.(100);

      await this.jobRunService.markCompleted({
        searchJobId,
        bullmqJobId,
        now: completedAt,
      });

      return {
        searchJobId,
        provider: discoveryResult.provider,
        totalFound: ingestionSummary.processed,
        qualifiedCount,
        stage: JobStage.DONE,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      await this.client.searchJob.update({
        where: { id: searchJobId },
        data: {
          status: JobStatus.FAILED,
          stage: currentStage,
          errorMessage: errorMessage.slice(0, 2000),
          completedAt: new Date(),
        },
      });

      await this.jobRunService.markFailed({
        searchJobId,
        bullmqJobId,
        error,
      });

      throw error;
    }
  }

  private async verifyLeadWebsite(
    lead: Lead,
    now: Date
  ): Promise<WebsiteCheckResult> {
    const checkResult = await this.websiteChecker.check({
      businessName: lead.businessName,
      candidateUrl: lead.websiteUrl,
      now,
    });

    const updateData: {
      websiteStatus: WebsiteStatus;
      websiteCheckedAt: Date;
      websiteUrl: string | null;
      normalizedDomain?: string | null;
    } = {
      websiteStatus: checkResult.status,
      websiteCheckedAt: checkResult.checkedAt,
      websiteUrl: checkResult.websiteUrl,
      normalizedDomain: checkResult.normalizedDomain,
    };

    try {
      await this.client.lead.update({
        where: { id: lead.id },
        data: updateData,
      });
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }

      delete updateData.normalizedDomain;
      await this.client.lead.update({
        where: { id: lead.id },
        data: updateData,
      });
    }

    await this.client.leadSource.create({
      data: {
        leadId: lead.id,
        provider: 'DIRECT_PROBE',
        sourceUrl: checkResult.evidenceUrl ?? lead.websiteUrl,
        metadata: {
          status: checkResult.status,
          reason: checkResult.reason,
          evidenceSnippet: checkResult.evidenceSnippet,
        } as Prisma.InputJsonValue,
        collectedAt: now,
      },
    });

    return checkResult;
  }

  private async extractContactsForLead(
    lead: Lead,
    metadata: Record<string, unknown> | null,
    now: Date
  ): Promise<void> {
    const sourceUrl =
      lead.facebookUrl ||
      lead.websiteUrl ||
      'https://dokanmela.local/discovery';
    const textSnippets = collectMetadataEvidenceStrings(metadata);

    const extracted = this.contactExtractor.extract({
      sourceUrl,
      text: textSnippets.join('\n'),
      places: lead.normalizedPhone
        ? {
            internationalPhoneNumber: lead.normalizedPhone,
            sourceUrl,
          }
        : undefined,
      now,
    });

    if (extracted.contacts.length === 0) {
      return;
    }

    await this.contactVerifier.recordContacts(
      extracted.contacts.map(contact => ({
        leadId: lead.id,
        type: contact.type,
        value: contact.value,
        sourceUrl: contact.sourceUrl,
        extractedAt: contact.extractedAt,
      }))
    );
  }

  private async resolveDefaultOutreachLanguage(): Promise<OutreachLanguage> {
    const setting = await this.client.appSetting.findUnique({
      where: { key: 'outreachLanguage' },
      select: { value: true },
    });

    return setting?.value === 'en' ? 'en' : 'bn';
  }

  private async isEligibleForQualification(
    searchJob: SearchJob,
    lead: Lead,
    websiteStatus: WebsiteStatus
  ): Promise<boolean> {
    if (
      searchJob.requireFacebook &&
      !lead.hasActiveFacebook &&
      !lead.facebookUrl
    ) {
      return false;
    }

    if (searchJob.noWebsiteOnly) {
      const allowedStatuses: WebsiteStatus[] = searchJob.includeUnknownWebsite
        ? [WebsiteStatus.NO_WEBSITE_FOUND, WebsiteStatus.UNKNOWN]
        : [WebsiteStatus.NO_WEBSITE_FOUND];
      if (!allowedStatuses.includes(websiteStatus)) {
        return false;
      }
    }

    if (searchJob.requirePhone && !lead.normalizedPhone) {
      const phoneContact = await this.client.leadContact.findFirst({
        where: {
          leadId: lead.id,
          type: { in: [ContactType.PHONE, ContactType.WHATSAPP] },
          verificationStatus: { not: VerificationStatus.INVALID },
        },
        select: { id: true },
      });
      if (!phoneContact) {
        return false;
      }
    }

    return true;
  }

  private async qualifyAndScoreLead(
    lead: Lead,
    websiteStatus: WebsiteStatus,
    outreachLanguage: OutreachLanguage,
    now: Date
  ): Promise<void> {
    const contacts = await this.client.leadContact.findMany({
      where: { leadId: lead.id },
    });

    const sources = await this.client.leadSource.findMany({
      where: { leadId: lead.id },
    });

    const evidenceLines = sources.flatMap(source =>
      collectMetadataEvidenceStrings(source.metadata)
    );

    const phoneContact =
      lead.normalizedPhone ||
      contacts.find(
        c =>
          (c.type === ContactType.PHONE || c.type === ContactType.WHATSAPP) &&
          c.verificationStatus !== VerificationStatus.INVALID
      )?.value ||
      null;

    const emailContact =
      contacts.find(
        c =>
          c.type === ContactType.EMAIL &&
          c.verificationStatus !== VerificationStatus.INVALID
      )?.value || null;

    const outcome = await this.qualificationService.qualifyLead({
      leadId: lead.id,
      lead: {
        businessName: lead.businessName,
        category: lead.category,
        location: lead.location,
        city: lead.city,
        facebookUrl: lead.facebookUrl,
        websiteUrl: lead.websiteUrl,
        facebookEvidence: evidenceLines.join('\n'),
        websiteEvidence: '',
        contactPhone: phoneContact,
        contactEmail: emailContact,
      },
      outreachLanguage,
      now,
    });

    await this.scoringService.scoreLead({
      leadId: lead.id,
      hasActiveFacebook: lead.hasActiveFacebook,
      websiteStatus: toSharedWebsiteStatus(websiteStatus),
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
  }
}

export function createDiscoveryWorker(
  connection: ConnectionOptions,
  deps: DiscoveryProcessorDependencies = {},
  concurrency = 2
): Worker<DiscoveryJobPayload, DiscoveryProcessorResult> {
  const processor = new DiscoveryProcessor(deps);

  return new Worker<DiscoveryJobPayload, DiscoveryProcessorResult>(
    WORKER_QUEUES.DISCOVERY,
    async (job: Job<DiscoveryJobPayload>) =>
      processor.process(job.data, {
        attemptNumber: job.attemptsMade + 1,
        reportProgress: async progress => {
          await job.updateProgress(progress);
        },
      }),
    {
      connection,
      concurrency,
    }
  );
}
