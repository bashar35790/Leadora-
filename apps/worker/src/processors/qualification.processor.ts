import {
  AiLeadQualificationService,
  ScoringService,
  buildPrivacySafeQualificationInput,
  computeQualificationEvidenceHash,
  hasValidPublicEmail,
  hasValidPublicPhone,
  isNonRetryableQualificationError,
  resolveOutreachLanguage,
  type OutreachLanguage,
} from '@dokanmela/core';
import {
  JobType,
  prisma as defaultPrisma,
  type PrismaClient,
} from '@dokanmela/db';
import { WebsiteStatus } from '@dokanmela/shared';
import { Worker, type ConnectionOptions, type Job } from 'bullmq';
import { WORKER_QUEUES } from '../queues/index.js';
import { JobRunService } from '../services/job-run.service.js';
import { buildQualificationJobId } from '../utils/job-id.js';

export interface QualificationJobPayload {
  leadId: string;
  outreachLanguage?: OutreachLanguage;
  force?: boolean;
  /** User who requested the on-demand qualification (for audit logging). */
  requestedBy?: string | null;
  searchJobId?: string;
  bullmqJobId?: string;
}

export interface QualificationProcessorResult {
  leadId: string;
  searchJobId: string | null;
  skipped: boolean;
  totalScore: number;
  evidenceHash: string;
  outreachLanguage: OutreachLanguage;
  qualificationStatus?: 'PENDING' | 'QUALIFIED' | 'FAILED';
  providerName?: string | null;
  modelName?: string | null;
}

export interface QualificationProcessorDependencies {
  client?: PrismaClient;
  qualificationService?: AiLeadQualificationService;
  scoringService?: ScoringService;
  jobRunService?: JobRunService;
  env?: NodeJS.ProcessEnv;
}

export interface QualificationProcessContext {
  attemptNumber?: number;
  reportProgress?: (progress: number) => Promise<void> | void;
  ipAddress?: string | null;
  now?: Date;
}

interface JobRunTracking {
  searchJobId: string;
  bullmqJobId: string;
}

function isSupportedLanguage(
  value: string | undefined
): value is OutreachLanguage {
  return value === 'bn' || value === 'en';
}

/**
 * Runs the AI qualification and deterministic scoring pipeline for one lead.
 *
 * The qualification service owns the deterministic pre-filter, privacy-safe
 * evidence builder, evidence-hash skip, and provider fallback chain:
 * - success persists `providerName`/`modelName` and marks the lead QUALIFIED;
 * - a pre-filter rejection or bad-request 4xx bug marks the lead FAILED and
 *   completes this job without retry;
 * - a retryable all-provider failure leaves the lead PENDING and rethrows so
 *   BullMQ retries with exponential backoff.
 */
export class QualificationProcessor {
  private readonly client: PrismaClient;
  private readonly qualificationService: AiLeadQualificationService;
  private readonly scoringService: ScoringService;
  private readonly jobRunService: JobRunService;

  constructor(deps: QualificationProcessorDependencies = {}) {
    const env = deps.env ?? process.env;
    this.client = deps.client ?? defaultPrisma;
    this.qualificationService =
      deps.qualificationService ??
      new AiLeadQualificationService({ client: this.client, env });
    this.scoringService =
      deps.scoringService ?? new ScoringService(this.client);
    this.jobRunService = deps.jobRunService ?? new JobRunService(this.client);
  }

  async process(
    payload: QualificationJobPayload,
    context: QualificationProcessContext = {}
  ): Promise<QualificationProcessorResult> {
    const leadId = payload.leadId?.trim();
    if (!leadId) {
      throw new Error('leadId is required to process qualification job');
    }

    if (
      payload.outreachLanguage !== undefined &&
      !isSupportedLanguage(payload.outreachLanguage)
    ) {
      throw new Error(
        `Unsupported outreach language: ${String(payload.outreachLanguage)}`
      );
    }

    const lead = await this.client.lead.findUnique({
      where: { id: leadId },
      include: {
        contacts: true,
        sources: true,
        aiQualification: true,
      },
    });

    if (!lead) {
      throw new Error(`Lead not found: ${leadId}`);
    }

    const now = context.now ?? new Date();
    const deterministicJobId = buildQualificationJobId(leadId);
    const searchJobId =
      payload.searchJobId?.trim() || (await this.resolveSearchJobId(leadId));
    const tracking: JobRunTracking | null = searchJobId
      ? {
          searchJobId,
          bullmqJobId: payload.bullmqJobId?.trim() || deterministicJobId,
        }
      : null;

    if (tracking) {
      await this.jobRunService.markStarted({
        searchJobId: tracking.searchJobId,
        jobType: JobType.QUALIFY_LEADS,
        bullmqJobId: tracking.bullmqJobId,
        attemptNumber: context.attemptNumber,
        now,
      });
    }

    try {
      const outreachLanguage = await this.resolveLanguage(
        payload.outreachLanguage,
        lead.aiQualification
      );
      const hasPublicPhone = hasValidPublicPhone(lead);
      const hasPublicEmail = hasValidPublicEmail(lead);

      let outcome;
      try {
        outcome = await this.qualificationService.qualifyLead({
          leadId,
          leadRecord: lead,
          websiteStatus: lead.websiteStatus,
          hasPublicPhone,
          outreachLanguage,
          now,
          force: payload.force,
        });
      } catch (error) {
        if (!isNonRetryableQualificationError(error)) {
          // Retryable all-provider failure: the lead stays PENDING and BullMQ
          // retries with exponential backoff.
          throw error;
        }

        // Pre-filter rejection or bad-request 4xx bug: the service already
        // marked the lead FAILED. Complete without retry and still calculate
        // the deterministic base score (no AI fields are invented).
        const evidenceHash = computeQualificationEvidenceHash(
          buildPrivacySafeQualificationInput(lead, outreachLanguage)
        );
        const score = await this.scoringService.scoreLead({
          leadId,
          hasActiveFacebook: lead.hasActiveFacebook,
          websiteStatus: WebsiteStatus[lead.websiteStatus],
          hasPublicPhone,
          hasPublicEmail,
          aiQualification: null,
          now,
        });

        if (tracking) {
          await this.jobRunService.markCompleted({
            searchJobId: tracking.searchJobId,
            bullmqJobId: tracking.bullmqJobId,
            now,
          });
        }

        await context.reportProgress?.(100);

        return {
          leadId,
          searchJobId: tracking?.searchJobId ?? null,
          skipped: true,
          totalScore: score.totalScore,
          evidenceHash,
          outreachLanguage,
          qualificationStatus: 'FAILED',
        };
      }

      const score = await this.scoringService.scoreLead({
        leadId,
        hasActiveFacebook: lead.hasActiveFacebook,
        websiteStatus: WebsiteStatus[lead.websiteStatus],
        hasPublicPhone,
        hasPublicEmail,
        aiQualification: {
          hasProductShowcase: outcome.qualification.hasProductShowcase,
          productEvidenceSnippet: outcome.qualification.productEvidenceSnippet,
          hasOnlineOrdering: outcome.qualification.hasOnlineOrdering,
          orderingEvidenceSnippet:
            outcome.qualification.orderingEvidenceSnippet,
        },
        now,
      });

      if (!outcome.skipped) {
        await this.recordActivity({
          leadId,
          userId: payload.requestedBy ?? null,
          totalScore: score.totalScore,
          outreachLanguage,
          evidenceHash: outcome.evidenceHash,
          providerName: outcome.providerName ?? null,
          modelName: outcome.modelName ?? null,
          ipAddress: context.ipAddress ?? null,
        });
      }

      if (tracking) {
        await this.jobRunService.markCompleted({
          searchJobId: tracking.searchJobId,
          bullmqJobId: tracking.bullmqJobId,
          now,
        });
      }

      await context.reportProgress?.(100);

      return {
        leadId,
        searchJobId: tracking?.searchJobId ?? null,
        skipped: outcome.skipped,
        totalScore: score.totalScore,
        evidenceHash: outcome.evidenceHash,
        outreachLanguage,
        qualificationStatus: 'QUALIFIED',
        providerName: outcome.providerName ?? null,
        modelName: outcome.modelName ?? null,
      };
    } catch (error) {
      if (tracking) {
        await this.jobRunService.markFailed({
          searchJobId: tracking.searchJobId,
          bullmqJobId: tracking.bullmqJobId,
          error,
          now,
        });
      }

      throw error;
    }
  }

  private async resolveLanguage(
    requested: OutreachLanguage | undefined,
    existing: { outreachLanguage: string } | null
  ): Promise<OutreachLanguage> {
    if (requested) {
      return requested;
    }

    const setting = await this.client.appSetting.findUnique({
      where: { key: 'outreachLanguage' },
      select: { value: true },
    });

    return resolveOutreachLanguage(
      requested,
      existing,
      typeof setting?.value === 'string' ? setting.value : null
    );
  }

  private async resolveSearchJobId(leadId: string): Promise<string | null> {
    const link = await this.client.searchJobLead.findFirst({
      where: { leadId },
      orderBy: { discoveredAt: 'asc' },
      select: { searchJobId: true },
    });

    return link?.searchJobId ?? null;
  }

  private async recordActivity(input: {
    leadId: string;
    userId: string | null;
    totalScore: number;
    outreachLanguage: OutreachLanguage;
    evidenceHash: string;
    providerName: string | null;
    modelName: string | null;
    ipAddress: string | null;
  }): Promise<void> {
    // The acting user may have been deleted since the job was queued; the FK
    // must not fail the qualification itself.
    const actor = input.userId
      ? await this.client.user.findUnique({
          where: { id: input.userId },
          select: { id: true },
        })
      : null;

    await this.client.activityLog.create({
      data: {
        userId: actor?.id ?? null,
        action: 'LEAD_QUALIFIED',
        entityType: 'LEAD',
        entityId: input.leadId,
        metadata: {
          totalScore: input.totalScore,
          outreachLanguage: input.outreachLanguage,
          evidenceHash: input.evidenceHash,
          providerName: input.providerName,
          modelName: input.modelName,
        },
        ipAddress: input.ipAddress,
      },
    });
  }
}

export function createQualificationWorker(
  connection: ConnectionOptions,
  deps: QualificationProcessorDependencies = {},
  concurrency = 2
): Worker<QualificationJobPayload, QualificationProcessorResult> {
  const processor = new QualificationProcessor(deps);

  return new Worker<QualificationJobPayload, QualificationProcessorResult>(
    WORKER_QUEUES.QUALIFICATION,
    async (job: Job<QualificationJobPayload>) =>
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
