import {
  AiLeadQualificationService,
  CACHE_KEYS,
  ContactExtractorService,
  ContactVerificationService,
  DiscoveryIngestionService,
  DiscoveryOrchestrator,
  ProviderQuota,
  ScoringService,
  WebsiteCheckerService,
  cacheService,
  canonicalizeFacebookUrl,
  createConfiguredDiscoveryProviders,
  createConfiguredPlacesVerifier,
  isRetryableQualificationError,
  resolveOutreachLanguage,
  type DiscoveryProvider,
  type OutreachLanguage,
  type PlacesVerifier,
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
  runNumber?: number;
}

export interface DiscoveryProcessorResult {
  searchJobId: string;
  provider: string;
  totalFound: number;
  qualifiedCount: number;
  stage: JobStage;
  status: JobStatus;
  partial: boolean;
  skippedProviders: string[];
}

export interface DiscoveryProcessorDependencies {
  client?: PrismaClient;
  /** Legacy single provider injection (wrapped by the orchestrator). */
  discoveryProvider?: DiscoveryProvider;
  /** Explicit ordered discovery providers (OSM, Brave, mock, ...). */
  discoveryProviders?: readonly DiscoveryProvider[];
  /** Explicit orchestrator injection (tests). */
  orchestrator?: DiscoveryOrchestrator;
  quota?: ProviderQuota | null;
  placesVerifier?: PlacesVerifier | null;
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

function collectMetadataEvidenceStrings(metadata: unknown): string[] {
  if (!metadata || typeof metadata !== 'object') {
    return [];
  }

  const lines: string[] = [];
  for (const [key, value] of Object.entries(
    metadata as Record<string, unknown>
  )) {
    if (
      [
        'id',
        'externalId',
        'placeId',
        'provider',
        'sourceUrl',
        'osmId',
        'osmType',
        'attribution',
        'attributionUrl',
      ].includes(key)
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
  private readonly orchestrator: DiscoveryOrchestrator;
  private readonly discoveryProviders: readonly DiscoveryProvider[];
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
    this.ingestionService =
      deps.ingestionService ?? new DiscoveryIngestionService(this.client);

    const quota =
      deps.quota !== undefined
        ? deps.quota
        : new ProviderQuota({ client: this.client, env });

    if (deps.orchestrator) {
      this.orchestrator = deps.orchestrator;
      this.discoveryProviders =
        deps.discoveryProviders ??
        (deps.discoveryProvider ? [deps.discoveryProvider] : []);
    } else {
      const providers =
        deps.discoveryProviders ??
        (deps.discoveryProvider
          ? [deps.discoveryProvider]
          : createConfiguredDiscoveryProviders(env, { quota }));
      this.discoveryProviders = providers;
      const verifier =
        deps.placesVerifier !== undefined
          ? deps.placesVerifier
          : createConfiguredPlacesVerifier(env, { quota: null });

      this.orchestrator = new DiscoveryOrchestrator({
        client: this.client,
        quota,
        ingestion: this.ingestionService,
        verifier: verifier ?? null,
      });
    }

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
      // Stage 1: DISCOVERING (OSM / Brave / mock via orchestrator + dedup).
      await updateProgress(JobStage.DISCOVERING, 10, { startedAt: now });

      const orchestration = await this.orchestrator.run({
        searchJobId,
        createdById: searchJob.createdById,
        category: searchJob.category,
        location: searchJob.location,
        keywords: searchJob.keywords,
        limit: searchJob.leadLimit,
        providers: this.discoveryProviders,
        now,
        // The processor owns the final status so partial markers are not
        // cleared by subsequent stage updates.
        updateJobStatus: false,
      });

      await updateProgress(JobStage.DISCOVERING, 35, {
        totalFound: orchestration.processed,
      });

      // Stage 2: VERIFYING (independent website verification).
      await updateProgress(JobStage.VERIFYING, 45);

      const leads = orchestration.leads;
      const verifyResults = new Map<string, WebsiteCheckResult>();

      for (const lead of leads) {
        const result = await this.verifyLeadWebsite(lead, now);
        verifyResults.set(lead.id, result);
      }

      await updateProgress(JobStage.VERIFYING, 60);

      // Stage 3: EXTRACTING.
      await updateProgress(JobStage.EXTRACTING, 65);

      for (const lead of leads) {
        const business =
          orchestration.businesses.find(
            item =>
              item.businessName === lead.businessName ||
              (item.facebookUrl &&
                canonicalizeFacebookUrl(item.facebookUrl) === lead.facebookUrl)
          ) ?? null;

        await this.extractContactsForLead(
          lead,
          (business?.metadata as Record<string, unknown> | null) ?? null,
          now
        );
      }

      await updateProgress(JobStage.EXTRACTING, 75);

      // Stage 4: QUALIFYING.
      await updateProgress(JobStage.QUALIFYING, 80);

      const outreachLanguage = await this.resolveDefaultOutreachLanguage();
      let qualifiedCount = 0;

      for (const lead of leads) {
        const verifiedStatus =
          (verifyResults.get(lead.id)?.status as WebsiteStatus | undefined) ??
          (lead.websiteStatus as WebsiteStatus);

        const eligible = await this.isEligibleForQualification(
          searchJob,
          lead,
          verifiedStatus
        );

        if (!eligible) {
          continue;
        }

        const qualified = await this.qualifyAndScoreLead(
          lead,
          verifiedStatus,
          outreachLanguage,
          now
        );
        if (qualified) {
          qualifiedCount += 1;
        }
      }

      await updateProgress(JobStage.QUALIFYING, 95, { qualifiedCount });

      // Stage 5: DONE / PARTIAL.
      const completedAt = context.now ?? new Date();
      const partial = orchestration.partial;
      const skippedProviders = orchestration.skippedProviders.map(
        item => item.provider
      );
      const finalStatus = partial ? JobStatus.PARTIAL : JobStatus.COMPLETED;
      const partialMessage = partial
        ? `Provider quota exhausted; skipped ${Array.from(
            new Set(skippedProviders)
          ).join(', ')}. Resumable after daily quota reset.`
        : null;

      await this.client.searchJob.update({
        where: { id: searchJobId },
        data: {
          status: finalStatus,
          stage: JobStage.DONE,
          progress: 100,
          totalFound: orchestration.processed,
          qualifiedCount,
          completedAt,
          errorMessage: partialMessage,
        },
      });
      await context.reportProgress?.(100);

      await this.jobRunService.markCompleted({
        searchJobId,
        bullmqJobId,
        now: completedAt,
      });

      if (typeof cacheService?.del === 'function') {
        await cacheService
          .del(CACHE_KEYS.analyticsOverview(searchJob.createdById))
          .catch(() => undefined);
      }

      return {
        searchJobId,
        provider: orchestration.provider,
        totalFound: orchestration.processed,
        qualifiedCount,
        stage: JobStage.DONE,
        status: finalStatus,
        partial,
        skippedProviders,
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

    return resolveOutreachLanguage(
      undefined,
      null,
      typeof setting?.value === 'string' ? setting.value : null
    );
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
  ): Promise<boolean> {
    const contacts = await this.client.leadContact.findMany({
      where: { leadId: lead.id },
    });

    const sources = await this.client.leadSource.findMany({
      where: { leadId: lead.id },
    });

    const hasPublicPhone =
      Boolean(lead.normalizedPhone) ||
      contacts.some(
        contact =>
          (contact.type === ContactType.PHONE ||
            contact.type === ContactType.WHATSAPP) &&
          contact.verificationStatus !== VerificationStatus.INVALID
      );
    const hasPublicEmail = contacts.some(
      contact =>
        contact.type === ContactType.EMAIL &&
        contact.verificationStatus !== VerificationStatus.INVALID
    );

    let qualification: {
      hasProductShowcase: boolean;
      productEvidenceSnippet: string | null;
      hasOnlineOrdering: boolean;
      orderingEvidenceSnippet: string | null;
    } | null = null;

    try {
      const outcome = await this.qualificationService.qualifyLead({
        leadId: lead.id,
        leadRecord: {
          ...lead,
          websiteStatus,
          contacts,
          sources,
        },
        websiteStatus,
        hasPublicPhone,
        outreachLanguage,
        now,
      });

      qualification = {
        hasProductShowcase: outcome.qualification.hasProductShowcase,
        productEvidenceSnippet: outcome.qualification.productEvidenceSnippet,
        hasOnlineOrdering: outcome.qualification.hasOnlineOrdering,
        orderingEvidenceSnippet: outcome.qualification.orderingEvidenceSnippet,
      };
    } catch (error) {
      // A pre-filter rejection or retryable all-provider failure is recorded
      // on the lead by the qualification service; discovery continues so one
      // lead cannot fail the whole search job.
      const message = error instanceof Error ? error.message : String(error);
      console.warn(
        `[DISCOVERY_QUALIFICATION] Lead ${lead.id} not qualified: ${message}${
          isRetryableQualificationError(error) ? ' (retryable)' : ''
        }`
      );
    }

    await this.scoringService.scoreLead({
      leadId: lead.id,
      hasActiveFacebook: lead.hasActiveFacebook,
      websiteStatus: toSharedWebsiteStatus(websiteStatus),
      hasPublicPhone,
      hasPublicEmail,
      aiQualification: qualification,
      now,
    });

    return qualification !== null;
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
