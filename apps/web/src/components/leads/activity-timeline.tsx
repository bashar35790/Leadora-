'use client';

import type { ActivityLogDto } from '@dokanmela/shared';
import { useQuery } from '@tanstack/react-query';
import { Clock, History } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiClient } from '@/lib/api-client';

interface LeadActivityResponse {
  activities: ActivityLogDto[];
}

const ACTION_LABELS: Record<string, string> = {
  LEAD_CREATED: 'Lead Discovered',
  LEAD_QUALIFIED: 'AI Qualification Completed',
  STATUS_UPDATED: 'Lead Status Updated',
  BULK_STATUS_UPDATED: 'Bulk Status Updated',
  NOTE_ADDED: 'Sales Note Added',
  EXPORTED: 'Exported to Google Sheets',
};

function formatActionTitle(action: string): string {
  return (
    ACTION_LABELS[action] ??
    action
      .toLowerCase()
      .split('_')
      .map(part => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ')
  );
}

function formatActivityDate(dateValue: Date | string): string {
  const date = typeof dateValue === 'string' ? new Date(dateValue) : dateValue;
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatMetadataEntries(
  metadata?: Record<string, unknown> | null
): Array<[string, string]> {
  if (!metadata || typeof metadata !== 'object') {
    return [];
  }

  return Object.entries(metadata)
    .filter(([, val]) => val !== null && val !== undefined && val !== '')
    .slice(0, 4)
    .map(([key, val]) => [
      key,
      typeof val === 'object' ? JSON.stringify(val) : String(val),
    ]);
}

export function ActivityTimeline({ leadId }: { leadId: string }) {
  const activityQuery = useQuery<LeadActivityResponse>({
    queryKey: ['lead-activity', leadId],
    queryFn: () =>
      apiClient.get<LeadActivityResponse>(`/leads/${leadId}/activity`),
    enabled: Boolean(leadId),
  });

  const activities = activityQuery.data?.activities ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-primary" />
          <CardTitle>Activity Audit Trail</CardTitle>
        </div>
        <Badge variant="secondary">{activities.length} events</Badge>
      </CardHeader>

      <CardContent>
        {activityQuery.isLoading ? (
          <div className="h-28 animate-pulse rounded-xl bg-[#151716]" />
        ) : activities.length === 0 ? (
          <div className="rounded-xl border border-white/[0.05] bg-[#151716] px-4 py-5 text-center text-xs text-muted-foreground">
            No audit events recorded for this lead yet.
          </div>
        ) : (
          <ol className="relative ml-2 space-y-4 border-l border-white/10 pl-5">
            {activities.map(item => {
              const metaEntries = formatMetadataEntries(item.metadata);

              return (
                <li key={item.id} className="relative">
                  <span
                    aria-hidden="true"
                    className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface-card bg-primary"
                  />

                  <div className="rounded-xl border border-white/[0.06] bg-[#151716] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">
                        {formatActionTitle(item.action)}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {formatActivityDate(item.createdAt)}
                      </span>
                    </div>

                    <div className="mt-1 text-[11px] text-muted-foreground">
                      Actor:{' '}
                      <span className="text-[#d4d8d5]">
                        {item.user?.name || item.user?.email || 'System'}
                      </span>
                    </div>

                    {metaEntries.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {metaEntries.map(([key, value]) => (
                          <span
                            key={key}
                            className="rounded-md bg-surface-elevated px-2 py-0.5 text-[11px] text-[#cbd0cd]"
                          >
                            {key}: {value}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
