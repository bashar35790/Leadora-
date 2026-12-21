import { JobStage, JobStatus } from '@dokanmela/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';

const JOB_STATUS_META: Record<
  JobStatus,
  { label: string; variant: BadgeProps['variant'] }
> = {
  [JobStatus.PENDING]: { label: 'Queued', variant: 'secondary' },
  [JobStatus.ACTIVE]: { label: 'Running', variant: 'info' },
  [JobStatus.PARTIAL]: { label: 'Partial', variant: 'warning' },
  [JobStatus.COMPLETED]: { label: 'Completed', variant: 'success' },
  [JobStatus.FAILED]: { label: 'Failed', variant: 'destructive' },
  [JobStatus.CANCELLED]: { label: 'Cancelled', variant: 'warning' },
};

const JOB_STAGE_LABELS: Record<JobStage, string> = {
  [JobStage.QUEUED]: 'Queued',
  [JobStage.DISCOVERING]: 'Discovering',
  [JobStage.VERIFYING]: 'Verifying',
  [JobStage.EXTRACTING]: 'Extracting',
  [JobStage.QUALIFYING]: 'Qualifying',
  [JobStage.EXPORTING]: 'Exporting',
  [JobStage.DONE]: 'Done',
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const meta = JOB_STATUS_META[status] ?? {
    label: status,
    variant: 'secondary' as const,
  };

  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}

export function JobStageBadge({ stage }: { stage: JobStage }) {
  return (
    <Badge
      variant="outline"
      className="font-medium normal-case tracking-normal"
    >
      {JOB_STAGE_LABELS[stage] ?? stage}
    </Badge>
  );
}
