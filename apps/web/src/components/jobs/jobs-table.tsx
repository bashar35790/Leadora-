'use client';

import { JobStatus, type SearchJobDto } from '@dokanmela/shared';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  MapPin,
  RefreshCw,
  SearchX,
} from 'lucide-react';
import Link from 'next/link';
import {
  JobStageBadge,
  JobStatusBadge,
} from '@/components/jobs/job-status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export interface JobsPaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

interface JobsTableProps {
  jobs: SearchJobDto[];
  pagination: JobsPaginationMeta;
  isLoading: boolean;
  retryingJobId: string | null;
  onRetry: (job: SearchJobDto) => void;
  onPageChange: (page: number) => void;
}

function toDate(
  value: SearchJobDto['createdAt'] | null | undefined
): Date | null {
  if (!value) {
    return null;
  }
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatElapsed(job: SearchJobDto): string {
  const start = toDate(job.startedAt);
  if (!start) {
    return '—';
  }

  const finished =
    toDate(job.completedAt) ??
    (job.status === JobStatus.ACTIVE || job.status === JobStatus.PENDING
      ? new Date()
      : null);

  if (!finished) {
    return '—';
  }

  const seconds = Math.max(
    0,
    Math.round((finished.getTime() - start.getTime()) / 1000)
  );

  if (seconds < 60) {
    return `${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  if (minutes < 60) {
    return `${minutes}m ${remainingSeconds}s`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `${hours}h ${remainingMinutes}m`;
}

function formatDateTime(value: SearchJobDto['createdAt'] | null | undefined) {
  const date = toDate(value);
  if (!date) {
    return '—';
  }

  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function JobsTable({
  jobs,
  pagination,
  isLoading,
  retryingJobId,
  onRetry,
  onPageChange,
}: JobsTableProps) {
  const startItem =
    pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const endItem = Math.min(
    pagination.page * pagination.limit,
    pagination.total
  );

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <CardTitle>Search Jobs</CardTitle>
          <span className="rounded-md bg-surface-elevated px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
            {pagination.total.toLocaleString()} total
          </span>
        </div>

        <Button asChild variant="secondary" size="sm">
          <Link href="/discovery">
            <SearchX className="h-3.5 w-3.5" />
            New Discovery
          </Link>
        </Button>
      </CardHeader>

      <CardContent className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Search Criteria</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Stage</TableHead>
              <TableHead className="text-right">Found</TableHead>
              <TableHead className="text-right">Qualified</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Started</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>

          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, index) => (
                <TableRow key={`skeleton-${index}`}>
                  <TableCell colSpan={8}>
                    <div className="h-8 w-full animate-pulse rounded-lg bg-surface-elevated/60" />
                  </TableCell>
                </TableRow>
              ))
            ) : jobs.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="py-12 text-center text-xs text-muted-foreground"
                >
                  No search jobs yet. Launch a discovery run from the Find Leads
                  page to build your search history.
                </TableCell>
              </TableRow>
            ) : (
              jobs.map(job => {
                const isRetrying = retryingJobId === job.id;
                const canRetry =
                  job.status === JobStatus.FAILED ||
                  job.status === JobStatus.PARTIAL;

                return (
                  <TableRow key={job.id}>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <span className="text-sm font-medium text-white">
                          {job.category}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                          <MapPin className="h-3 w-3" />
                          {job.location} · limit {job.leadLimit}
                        </span>
                        {job.keywords.length > 0 ? (
                          <span className="max-w-[220px] truncate text-[11px] text-muted-foreground">
                            {job.keywords.join(', ')}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell>
                      <JobStatusBadge status={job.status} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <JobStageBadge stage={job.stage} />
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {Math.max(0, Math.min(100, job.progress))}%
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-sm font-semibold tabular-nums text-white">
                      {job.totalFound}
                    </TableCell>
                    <TableCell className="text-right text-sm font-semibold tabular-nums text-primary">
                      {job.qualifiedCount}
                    </TableCell>
                    <TableCell className="text-xs tabular-nums text-[#d4d8d5]">
                      {formatElapsed(job)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(job.startedAt ?? job.createdAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1.5">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/discovery?jobId=${job.id}`}>
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </Link>
                        </Button>
                        {canRetry ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            disabled={isRetrying}
                            onClick={() => onRetry(job)}
                          >
                            {isRetrying ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            Retry
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>

        <div className="flex flex-col items-center justify-between gap-3 border-t border-white/[0.06] pt-4 text-xs text-muted-foreground sm:flex-row">
          <div className="tabular-nums">
            Showing <span className="font-medium text-white">{startItem}</span>–
            <span className="font-medium text-white">{endItem}</span> of{' '}
            <span className="font-medium text-white">
              {pagination.total.toLocaleString()}
            </span>{' '}
            jobs
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!pagination.hasPrevPage || isLoading}
              onClick={() => onPageChange(pagination.page - 1)}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </Button>
            <span className="px-2 tabular-nums text-[#d4d8d5]">
              Page {pagination.page} of {Math.max(1, pagination.totalPages)}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={!pagination.hasNextPage || isLoading}
              onClick={() => onPageChange(pagination.page + 1)}
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
