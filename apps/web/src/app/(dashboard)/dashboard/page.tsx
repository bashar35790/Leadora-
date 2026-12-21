'use client';

import { LeadStatus, WebsiteStatus, type LeadDto } from '@dokanmela/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, RefreshCw, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import {
  CategoryDonutChart,
  type CategoryBreakdownDatum,
} from '@/components/dashboard/category-donut-chart';
import { MetricCard } from '@/components/dashboard/metric-card';
import {
  ScoreDistributionChart,
  type ScoreBucketDatum,
} from '@/components/dashboard/score-distribution-chart';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiClient, isApiError } from '@/lib/api-client';

interface AnalyticsOverviewResponse {
  totalLeads: number;
  noWebsiteLeads: number;
  verifiedPhones: number;
  highPotentialLeads: number;
  highPotentialThreshold: number;
  scoreDistribution: ScoreBucketDatum[];
  categoryBreakdown: CategoryBreakdownDatum[];
}

interface TopLeadsResponse {
  leads: LeadDto[];
}

function getWebsiteBadge(status: WebsiteStatus): {
  label: string;
  variant: BadgeProps['variant'];
} {
  switch (status) {
    case WebsiteStatus.NO_WEBSITE_FOUND:
      return { label: 'No Website Found', variant: 'success' };
    case WebsiteStatus.UNKNOWN:
      return { label: 'Unknown', variant: 'warning' };
    case WebsiteStatus.HAS_WEBSITE:
      return { label: 'Has Website', variant: 'secondary' };
  }
}

function getLeadStatusBadge(status: LeadStatus): {
  label: string;
  variant: BadgeProps['variant'];
} {
  switch (status) {
    case LeadStatus.CONVERTED:
    case LeadStatus.INTERESTED:
      return { label: status.replace('_', ' '), variant: 'success' };
    case LeadStatus.CONTACTED:
    case LeadStatus.REVIEWED:
      return { label: status.replace('_', ' '), variant: 'warning' };
    case LeadStatus.REJECTED:
    case LeadStatus.NOT_INTERESTED:
      return { label: status.replace('_', ' '), variant: 'destructive' };
    default:
      return { label: status, variant: 'info' };
  }
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return 'LD';
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
}

export default function DashboardOverviewPage() {
  const { user } = useAuth();
  const [refreshRequested, setRefreshRequested] = useState(false);

  const overviewQuery = useQuery<AnalyticsOverviewResponse>({
    queryKey: ['analytics', 'overview', user?.id ?? null, refreshRequested],
    queryFn: () =>
      apiClient.get<AnalyticsOverviewResponse>('/analytics/overview', {
        query: refreshRequested ? { refresh: 'true' } : undefined,
      }),
  });

  const topLeadsQuery = useQuery<TopLeadsResponse>({
    queryKey: ['leads', 'top-preview', user?.id ?? null],
    queryFn: () =>
      apiClient.get<TopLeadsResponse>('/leads', {
        query: { limit: 5, sortBy: 'totalScore', sortOrder: 'desc' },
      }),
  });

  const data = overviewQuery.data;
  const totalLeads = data?.totalLeads ?? 0;
  const noWebsitePct =
    totalLeads > 0
      ? Math.round(((data?.noWebsiteLeads ?? 0) / totalLeads) * 100)
      : 0;
  const highPotentialPct =
    totalLeads > 0
      ? Math.round(((data?.highPotentialLeads ?? 0) / totalLeads) * 100)
      : 0;

  async function handleRefresh() {
    setRefreshRequested(true);
    await Promise.all([overviewQuery.refetch(), topLeadsQuery.refetch()]);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          Real-time discovery funnel metrics across Bangladeshi SME leads.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleRefresh()}
          disabled={overviewQuery.isFetching}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${overviewQuery.isFetching ? 'animate-spin' : ''}`}
          />
          Refresh Metrics
        </Button>
      </div>

      {overviewQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#522327] bg-[#381a1c]/70 px-4 py-3 text-xs text-[#fca5a5]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-[#f87171]" />
            <span>
              {isApiError(overviewQuery.error)
                ? overviewQuery.error.message
                : 'Failed to load analytics overview.'}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void overviewQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : null}

      {/* Top KPI Row */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          title="Total Leads"
          value={totalLeads}
          badgeText="Indexed SMEs"
          badgeVariant="secondary"
          tooltip="Total unique businesses indexed after deduplication"
          isLoading={overviewQuery.isLoading}
        />

        <MetricCard
          title="No Website Found"
          value={data?.noWebsiteLeads ?? 0}
          badgeText={`${noWebsitePct}% of total`}
          badgeVariant="success"
          tooltip="No independent website discovered through configured sources"
          isLoading={overviewQuery.isLoading}
        />

        <MetricCard
          title="Verified Phones"
          value={data?.verifiedPhones ?? 0}
          badgeText="+880 E.164"
          badgeVariant="info"
          tooltip="Verified public Bangladeshi business phone contacts"
          isLoading={overviewQuery.isLoading}
        />

        <MetricCard
          title="High-Potential Leads"
          value={data?.highPotentialLeads ?? 0}
          badgeText={`Score >= ${data?.highPotentialThreshold ?? 75} · ${highPotentialPct}%`}
          badgeVariant={
            (data?.highPotentialLeads ?? 0) > 0 ? 'success' : 'warning'
          }
          tooltip="Leads scoring at or above the qualification threshold"
          isLoading={overviewQuery.isLoading}
        />
      </section>

      {/* Middle Bento Row */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <ScoreDistributionChart
            data={data?.scoreDistribution ?? []}
            isLoading={overviewQuery.isLoading}
          />
        </div>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <Card className="ai-suggestion-glow border-primary/20">
            <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-sm font-medium text-white">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <span>Lead Discovery &amp; Pitch Queue</span>
                </div>
                <p className="text-xs leading-relaxed text-[#a8aea9]">
                  {data && data.noWebsiteLeads > 0
                    ? `${data.noWebsiteLeads.toLocaleString()} leads currently have no discovered independent website.`
                    : 'Run targeted category discovery to populate your SME pipeline.'}
                </p>
              </div>
              <Button asChild size="sm" className="shrink-0">
                <Link href="/discovery">Find Leads</Link>
              </Button>
            </CardContent>
          </Card>

          <CategoryDonutChart
            data={data?.categoryBreakdown ?? []}
            totalLeads={totalLeads}
            isLoading={overviewQuery.isLoading}
          />
        </div>
      </section>

      {/* Top High-Potential Leads Preview */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <CardTitle>Top Potential Leads</CardTitle>
          <Button asChild variant="secondary" size="sm">
            <Link href="/leads">
              View All Leads
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {topLeadsQuery.isLoading ? (
            <div className="h-36 w-full animate-pulse rounded-xl bg-[#151716]" />
          ) : (topLeadsQuery.data?.leads.length ?? 0) === 0 ? (
            <div className="flex h-32 items-center justify-center rounded-xl border border-white/[0.04] bg-[#151716] text-xs text-muted-foreground">
              No leads discovered yet. Start a discovery search to populate this
              table.
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Business Name</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>City</TableHead>
                  <TableHead>Website Status</TableHead>
                  <TableHead>Score</TableHead>
                  <TableHead className="text-right">Lead Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {topLeadsQuery.data?.leads.map(lead => {
                  const webBadge = getWebsiteBadge(lead.websiteStatus);
                  const statusBadge = getLeadStatusBadge(lead.status);

                  return (
                    <TableRow key={lead.id}>
                      <TableCell>
                        <Link
                          href={`/leads/${lead.id}`}
                          className="flex items-center gap-2.5 font-medium text-white hover:text-primary"
                        >
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-[11px] font-semibold text-white">
                            {getInitials(lead.businessName)}
                          </span>
                          <span>{lead.businessName}</span>
                        </Link>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {lead.category}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {lead.city || lead.location}
                      </TableCell>
                      <TableCell>
                        <Badge variant={webBadge.variant}>
                          {webBadge.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-semibold tabular-nums">
                        {lead.totalScore}
                      </TableCell>
                      <TableCell className="text-right">
                        <Badge variant={statusBadge.variant}>
                          {statusBadge.label}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
