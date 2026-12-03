import { LeadStatus, WebsiteStatus } from '@dokanmela/shared';
import { Badge, type BadgeProps } from '@/components/ui/badge';

const LEAD_STATUS_META: Record<
  LeadStatus,
  { label: string; variant: BadgeProps['variant'] }
> = {
  [LeadStatus.NEW]: { label: 'New', variant: 'info' },
  [LeadStatus.REVIEWED]: { label: 'Reviewed', variant: 'secondary' },
  [LeadStatus.CONTACTED]: { label: 'Contacted', variant: 'warning' },
  [LeadStatus.INTERESTED]: { label: 'Interested', variant: 'success' },
  [LeadStatus.NOT_INTERESTED]: {
    label: 'Not Interested',
    variant: 'destructive',
  },
  [LeadStatus.CONVERTED]: { label: 'Converted', variant: 'success' },
  [LeadStatus.REJECTED]: { label: 'Rejected', variant: 'destructive' },
};

const WEBSITE_STATUS_META: Record<
  WebsiteStatus,
  { label: string; variant: BadgeProps['variant']; tooltip: string }
> = {
  [WebsiteStatus.NO_WEBSITE_FOUND]: {
    label: 'No Website Found',
    variant: 'success',
    tooltip: 'No independent website discovered through configured sources',
  },
  [WebsiteStatus.UNKNOWN]: {
    label: 'Unknown',
    variant: 'warning',
    tooltip: 'Candidate domain timed out or could not be verified',
  },
  [WebsiteStatus.HAS_WEBSITE]: {
    label: 'Has Website',
    variant: 'secondary',
    tooltip: 'Active independent business website verified',
  },
};

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  const meta = LEAD_STATUS_META[status] ?? {
    label: status,
    variant: 'secondary' as const,
  };

  return <Badge variant={meta.variant}>{meta.label}</Badge>;
}

export function WebsiteStatusBadge({ status }: { status: WebsiteStatus }) {
  const meta = WEBSITE_STATUS_META[status] ?? {
    label: status,
    variant: 'secondary' as const,
    tooltip: status,
  };

  return (
    <span title={meta.tooltip}>
      <Badge variant={meta.variant}>{meta.label}</Badge>
    </span>
  );
}
