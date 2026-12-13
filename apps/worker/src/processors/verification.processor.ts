import {
  WebsiteCheckerService,
  type WebsiteCheckReason,
  type WebsiteCheckResult,
} from '@dokanmela/core';
import {
  JobType,
  Prisma,
  WebsiteStatus,
  prisma as defaultPrisma,
  type Lead,
  type PrismaClient,
} from '@dokanmela/db';
import { Worker, type ConnectionOptions, type Job } from 'bullmq';
import { WORKER_QUEUES } from '../queues/index.js';
import { JobRunService } from '../services/job-run.service.js';
import { buildVerificationJobId } from '../utils/job-id.js';

/** Source provider recorded when a website is probed directly. */
export const VERIFICATION_EVIDENCE_PROVIDER = 'DIRECT_PROBE';

export interface VerificationJobPayload {
  leadId: string;
  /**
   * Owning search job. When omitted, the oldest `SearchJobLead` link for the
   * lead is used for `JobRun` tracking.
   */
  searchJobId?: string;
  bullmqJobId?: string;
}

export interface VerificationProcessorResult {
  leadId: string;
  searchJobId: string | null;
  websiteStatus: WebsiteStatus;
  reason: WebsiteCheckReason;
  websiteUrl: string | null;
  normalizedDomain: string | null;
  evidenceRecorded: boolean;
}

export interface VerificationProcessorDependencies {
  client?: PrismaClient;
  websiteChecker?: Pick<WebsiteCheckerService, 'check'>;
  jobRunService?: JobRunService;
}

export interface VerificationProcessContext {
  attemptNumber?: number;
  reportProgress?: (progress: number) => Promise<void> | void;
  now?: Date;
}

interface LeadWebsiteUpdate {
  websiteStatus: WebsiteStatus;
  websiteCheckedAt: Date;
  websiteUrl: string | null;
  normalizedDomain?: string | null;
}

/**
 * JobRun tracking is only meaningful when the verification belongs to a
 * search job. Leads inspected on demand may have no link at all.
 */
interface JobRunTracking {
  searchJobId: string;
  bullmqJobId: string;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002'
  );
}

/**
 * Builds the durable evidence payload persisted on `LeadSource`.
 *
 * Only public, non-sensitive probe diagnostics are retained so the audit trail
 * explains why the lead received its website status.
 */
function buildEvidenceMetadata(
  result: WebsiteCheckResult
): Prisma.InputJsonValue {
  return {
    status: result.status,
    reason: result.reason,
    evidenceUrl: result.evidenceUrl,
    evidenceSnippet: result.evidenceSnippet,
    checkedAt: result.checkedAt.toISOString(),
    candidateCount: result.candidates.length,
    candidates: result.candidates.map(candidate => ({
      candidateUrl: candidate.candidateUrl,
      status: candidate.status,
      reason: candidate.reason,
      httpStatus: candidate.httpStatus,
      finalUrl: candidate.finalUrl,
      normalizedDomain: candidate.normalizedDomain,
      title: candidate.title,
      snippet: candidate.snippet,
      matchedBusinessTokens: candidate.matchedBusinessTokens,
      missingBusinessTokens: candidate.missingBusinessTokens,
    })),
  };
}

export class VerificationProcessor {
  private readonly client: PrismaClient;
  private readonly websiteChecker: Pick<WebsiteCheckerService, 'check'>;
  private readonly jobRunService: JobRunService;

  constructor(deps: VerificationProcessorDependencies = {}) {
    this.client = deps.client ?? defaultPrisma;
    this.websiteChecker = deps.websiteChecker ?? new WebsiteCheckerService();
    this.jobRunService = deps.jobRunService ?? new JobRunService(this.client);
  }

  async process(
    payload: VerificationJobPayload,
    context: VerificationProcessContext = {}
  ): Promise<VerificationProcessorResult> {
    const leadId = payload.leadId?.trim();
    if (!leadId) {
      throw new Error('leadId is required to process verification job');
    }

    const lead = await this.client.lead.findUnique({
      where: { id: leadId },
    });

    if (!lead) {
      throw new Error(`Lead not found: ${leadId}`);
    }

    const now = context.now ?? new Date();
    const bullmqJobId =
      payload.bullmqJobId?.trim() || buildVerificationJobId(leadId, now);
    const searchJobId =
      payload.searchJobId?.trim() || (await this.resolveSearchJobId(leadId));

    const tracking: JobRunTracking | null = searchJobId
      ? { searchJobId, bullmqJobId }
      : null;

    if (tracking) {
      await this.jobRunService.markStarted({
        searchJobId: tracking.searchJobId,
        jobType: JobType.CHECK_WEBSITES,
        bullmqJobId: tracking.bullmqJobId,
        attemptNumber: context.attemptNumber,
        now,
      });
    }

    try {
      const checkResult = await this.websiteChecker.check({
        businessName: lead.businessName,
        candidateUrl: lead.websiteUrl,
        now,
      });

      await this.persistWebsiteStatus(lead, checkResult);
      await this.recordEvidence(lead, checkResult, now);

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
        websiteStatus: checkResult.status as WebsiteStatus,
        reason: checkResult.reason,
        websiteUrl: checkResult.websiteUrl ?? lead.websiteUrl,
        normalizedDomain: checkResult.normalizedDomain,
        evidenceRecorded: true,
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

  private async resolveSearchJobId(leadId: string): Promise<string | null> {
    const link = await this.client.searchJobLead.findFirst({
      where: { leadId },
      orderBy: { discoveredAt: 'asc' },
      select: { searchJobId: true },
    });

    return link?.searchJobId ?? null;
  }

  private async persistWebsiteStatus(
    lead: Lead,
    result: WebsiteCheckResult
  ): Promise<void> {
    const updateData: LeadWebsiteUpdate = {
      websiteStatus: result.status as WebsiteStatus,
      websiteCheckedAt: result.checkedAt,
      // Preserve the discovered candidate when the probe could not verify a
      // branded site, so the next run still has a URL to inspect.
      websiteUrl: result.websiteUrl ?? lead.websiteUrl,
      normalizedDomain: result.normalizedDomain,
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

      // `normalizedDomain` is globally unique. When another lead already owns
      // the domain, drop it from this row and keep the probe evidence intact.
      delete updateData.normalizedDomain;
      await this.client.lead.update({
        where: { id: lead.id },
        data: updateData,
      });
    }
  }

  private async recordEvidence(
    lead: Lead,
    result: WebsiteCheckResult,
    now: Date
  ): Promise<void> {
    await this.client.leadSource.create({
      data: {
        leadId: lead.id,
        provider: VERIFICATION_EVIDENCE_PROVIDER,
        sourceUrl: result.evidenceUrl ?? lead.websiteUrl,
        metadata: buildEvidenceMetadata(result),
        collectedAt: now,
      },
    });
  }
}

export function createVerificationWorker(
  connection: ConnectionOptions,
  deps: VerificationProcessorDependencies = {},
  concurrency = 4
): Worker<VerificationJobPayload, VerificationProcessorResult> {
  const processor = new VerificationProcessor(deps);

  return new Worker<VerificationJobPayload, VerificationProcessorResult>(
    WORKER_QUEUES.VERIFICATION,
    async (job: Job<VerificationJobPayload>) =>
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
