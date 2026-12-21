'use client';

import { JobStage, JobStatus, type SearchJobDto } from '@dokanmela/shared';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
} from 'lucide-react';
import Link from 'next/link';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const STAGE_STEPS: Array<{ stage: JobStage; label: string; hint: string }> = [
  {
    stage: JobStage.DISCOVERING,
    label: 'DISCOVERING',
    hint: 'Places & search queries',
  },
  {
    stage: JobStage.VERIFYING,
    label: 'VERIFYING',
    hint: 'Facebook & website probes',
  },
  {
    stage: JobStage.EXTRACTING,
    label: 'EXTRACTING',
    hint: 'Phones, emails & evidence',
  },
  {
    stage: JobStage.QUALIFYING,
    label: 'QUALIFYING',
    hint: 'AI fit pitch & scoring',
  },
  {
    stage: JobStage.DONE,
    label: 'DONE',
    hint: 'Ready in leads table',
  },
];

const STAGE_ORDER: Record<JobStage, number> = {
  [JobStage.QUEUED]: -1,
  [JobStage.DISCOVERING]: 0,
  [JobStage.VERIFYING]: 1,
  [JobStage.EXTRACTING]: 2,
  [JobStage.QUALIFYING]: 3,
  [JobStage.EXPORTING]: 3,
  [JobStage.DONE]: 4,
};

function getJobStatusBadge(status: JobStatus): {
  label: string;
  variant: BadgeProps['variant'];
} {
  switch (status) {
    case JobStatus.COMPLETED:
      return { label: 'Completed', variant: 'success' };
    case JobStatus.PARTIAL:
      return { label: 'Partial', variant: 'warning' };
    case JobStatus.ACTIVE:
      return { label: 'Running', variant: 'info' };
    case JobStatus.FAILED:
      return { label: 'Failed', variant: 'destructive' };
    case JobStatus.CANCELLED:
      return { label: 'Cancelled', variant: 'warning' };
    default:
      return { label: 'Queued', variant: 'secondary' };
  }
}

interface JobProgressCardProps {
  job: SearchJobDto | null;
  isPolling?: boolean;
}

export function JobProgressCard({
  job,
  isPolling = false,
}: JobProgressCardProps) {
  if (!job) {
    return (
      <Card className="h-full">
        <CardHeader className="pb-3">
          <CardTitle>Live Discovery Pipeline</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-elevated text-muted-foreground">
            <Clock className="h-5 w-5" />
          </div>
          <div className="max-w-xs space-y-1">
            <p className="text-sm font-medium text-white">
              No active discovery job selected
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Configure your category, target city, and filters on the left to
              track real-time pipeline stages here.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const statusBadge = getJobStatusBadge(job.status);
  const currentStageIndex = STAGE_ORDER[job.stage] ?? -1;
  const clampedProgress = Math.max(0, Math.min(100, job.progress));
  const isFinished =
    job.status === JobStatus.COMPLETED || job.status === JobStatus.PARTIAL;

  return (
    <Card className="ai-suggestion-glow h-full border-primary/20">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-4">
        <div>
          <CardTitle>Live Discovery Pipeline</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            {job.category} · {job.location} · Limit {job.leadLimit}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isPolling ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          ) : null}
          <Badge variant={statusBadge.variant}>{statusBadge.label}</Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Progress Meter */}
        <div className="rounded-xl border border-white/[0.06] bg-[#151716] p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[#d4d8d5]">
              Stage: <span className="text-primary">{job.stage}</span>
            </span>
            <span className="font-semibold tabular-nums text-white">
              {clampedProgress}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={clampedProgress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Discovery job progress"
            className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-surface-elevated"
          >
            <div
              style={{ width: `${clampedProgress}%` }}
              className={cn(
                'h-full rounded-full transition-all duration-300',
                job.status === JobStatus.FAILED
                  ? 'bg-destructive'
                  : 'bg-primary'
              )}
            />
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-white/[0.06] pt-3 text-xs">
            <div>
              <span className="text-muted-foreground">Leads Found</span>
              <div className="mt-0.5 text-lg font-semibold tabular-nums text-white">
                {job.totalFound}
              </div>
            </div>
            <div>
              <span className="text-muted-foreground">AI Qualified</span>
              <div className="mt-0.5 text-lg font-semibold tabular-nums text-primary">
                {job.qualifiedCount}
              </div>
            </div>
          </div>
        </div>

        {/* Stage Progression Timeline */}
        <ol className="space-y-2.5">
          {STAGE_STEPS.map((step, index) => {
            const isComplete =
              isFinished ||
              currentStageIndex > index ||
              (job.stage === JobStage.DONE && index === STAGE_STEPS.length - 1);
            const isCurrent =
              !isFinished &&
              job.status !== JobStatus.FAILED &&
              job.status !== JobStatus.PARTIAL &&
              currentStageIndex === index;

            return (
              <li
                key={step.stage}
                className={cn(
                  'flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs transition-colors',
                  isCurrent
                    ? 'border-primary/40 bg-primary/10'
                    : isComplete
                      ? 'border-[#1e4627] bg-[#14331b]/50'
                      : 'border-white/[0.05] bg-[#151716]'
                )}
              >
                <div className="flex items-center gap-2.5">
                  {isComplete ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ade80]" />
                  ) : isCurrent ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                  ) : (
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-surface-elevated" />
                  )}
                  <div>
                    <div
                      className={cn(
                        'font-semibold tracking-wide',
                        isCurrent
                          ? 'text-primary'
                          : isComplete
                            ? 'text-white'
                            : 'text-muted-foreground'
                      )}
                    >
                      {step.label}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {step.hint}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        {(job.status === JobStatus.FAILED ||
          job.status === JobStatus.PARTIAL) &&
        job.errorMessage ? (
          <div
            role={job.status === JobStatus.FAILED ? 'alert' : 'status'}
            className={
              job.status === JobStatus.PARTIAL
                ? 'flex items-start gap-2.5 rounded-xl border border-[#4e2c1e] bg-[#382118]/80 px-3.5 py-3 text-xs text-[#fdba74]'
                : 'flex items-start gap-2.5 rounded-xl border border-[#522327] bg-[#381a1c]/80 px-3.5 py-3 text-xs text-[#fca5a5]'
            }
          >
            <AlertCircle
              className={
                job.status === JobStatus.PARTIAL
                  ? 'mt-0.5 h-4 w-4 shrink-0 text-[#fb923c]'
                  : 'mt-0.5 h-4 w-4 shrink-0 text-[#f87171]'
              }
            />
            <span>{job.errorMessage}</span>
          </div>
        ) : null}

        {isFinished ? (
          <Button asChild className="w-full">
            <Link href="/leads">
              View Discovered Leads
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}
