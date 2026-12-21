'use client';

import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  Database,
  FlaskConical,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { apiClient, isApiError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type {
  ConnectionCheck,
  ProviderStatus,
  SettingsStatusDto,
} from '@/components/settings/types';

const DOT_COLORS: Record<string, string> = {
  success: 'bg-[#4ade80]',
  destructive: 'bg-[#f87171]',
  info: 'bg-[#38bdf8]',
  warning: 'bg-[#fb923c]',
  secondary: 'bg-[#a1a6a3]',
};

interface HealthPillProps {
  name: string;
  statusLabel: string;
  variant: BadgeProps['variant'];
  detail: string;
}

function HealthPill({ name, statusLabel, variant, detail }: HealthPillProps) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#151716] px-3.5 py-2.5">
      <span className="text-xs font-medium text-[#e4e7e5]">{name}</span>
      <div className="flex flex-col items-end gap-0.5">
        <Badge variant={variant} className="gap-1.5">
          <span
            className={cn(
              'h-1.5 w-1.5 rounded-full',
              DOT_COLORS[variant ?? 'secondary'] ?? DOT_COLORS.secondary
            )}
          />
          {statusLabel}
        </Badge>
        <span className="text-[10px] text-muted-foreground">{detail}</span>
      </div>
    </div>
  );
}

function connectionMeta(check: ConnectionCheck): {
  statusLabel: string;
  variant: BadgeProps['variant'];
  detail: string;
} {
  if (check.status === 'connected') {
    return {
      statusLabel: 'Connected',
      variant: 'success',
      detail:
        check.latencyMs != null ? `${check.latencyMs}ms latency` : 'Online',
    };
  }

  return {
    statusLabel: 'Disconnected',
    variant: 'destructive',
    detail: 'Unreachable',
  };
}

function providerMeta(status: ProviderStatus): {
  statusLabel: string;
  variant: BadgeProps['variant'];
  detail: string;
} {
  switch (status) {
    case 'configured':
      return {
        statusLabel: 'Configured',
        variant: 'success',
        detail: 'Live credentials present',
      };
    case 'mock':
      return {
        statusLabel: 'Mock',
        variant: 'info',
        detail: 'Simulated responses',
      };
    default:
      return {
        statusLabel: 'Not Configured',
        variant: 'warning',
        detail: 'Missing API key',
      };
  }
}

function formatCheckedAt(timestamp: string): string {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return 'just now';
  }
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function ApiHealthPills() {
  const statusQuery = useQuery<SettingsStatusDto>({
    queryKey: ['settings', 'status'],
    queryFn: () => apiClient.get<SettingsStatusDto>('/settings/status'),
    refetchInterval: 60_000,
  });

  const status = statusQuery.data;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-primary" />
            <CardTitle>System Health</CardTitle>
          </div>
          <CardDescription className="mt-1">
            Live connectivity for infrastructure and third-party providers.
            {status ? ` Checked at ${formatCheckedAt(status.timestamp)}.` : ''}
          </CardDescription>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void statusQuery.refetch()}
          disabled={statusQuery.isFetching}
        >
          <RefreshCw
            className={cn(
              'h-3.5 w-3.5',
              statusQuery.isFetching && 'animate-spin'
            )}
          />
          Refresh
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        {statusQuery.isError ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-[#522327] bg-[#381a1c]/70 px-3.5 py-3 text-xs text-[#fca5a5]"
          >
            <AlertCircle className="h-4 w-4 text-[#f87171]" />
            <span>
              {isApiError(statusQuery.error)
                ? statusQuery.error.message
                : 'Unable to load system status.'}
            </span>
          </div>
        ) : null}

        {status?.mockMode ? (
          <div className="flex items-center gap-2 rounded-xl border border-[#1b3e52] bg-[#132a38] px-3.5 py-2.5 text-xs text-[#7dd3fc]">
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              Mock provider mode is enabled. Discovery and AI calls use
              simulated data and do not hit external APIs.
            </span>
          </div>
        ) : null}

        {statusQuery.isLoading || !status ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <div
                key={`health-skeleton-${index}`}
                className="h-14 animate-pulse rounded-xl bg-surface-elevated/60"
              />
            ))}
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <Database className="h-3.5 w-3.5" />
                Infrastructure
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <HealthPill
                  name="PostgreSQL"
                  {...connectionMeta(status.database)}
                />
                <HealthPill name="Redis" {...connectionMeta(status.redis)} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5" />
                Providers
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                <HealthPill
                  name="Gemini AI"
                  {...providerMeta(status.providers.gemini)}
                />
                <HealthPill
                  name="xAI Grok"
                  {...providerMeta(status.providers.grok ?? 'not_configured')}
                />
                <HealthPill
                  name="OpenAI Compatible"
                  {...providerMeta(
                    status.providers.openAiCompat ?? 'not_configured'
                  )}
                />
                <HealthPill
                  name="Brave Search"
                  {...providerMeta(status.providers.braveSearch)}
                />
                <HealthPill
                  name="Google Places"
                  {...providerMeta(status.providers.googlePlaces)}
                />
                <HealthPill
                  name="Google Sheets"
                  {...providerMeta(status.providers.googleSheets)}
                />
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
