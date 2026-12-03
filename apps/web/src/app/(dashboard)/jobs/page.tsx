'use client';

import { JobStatus, type SearchJobDto } from '@dokanmela/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  JobsTable,
  type JobsPaginationMeta,
} from '@/components/jobs/jobs-table';
import { Button } from '@/components/ui/button';
import { apiClient, isApiError } from '@/lib/api-client';

interface SearchJobsApiResponse {
  jobs: SearchJobDto[];
  pagination: JobsPaginationMeta;
}

const EMPTY_PAGINATION: JobsPaginationMeta = {
  total: 0,
  page: 1,
  limit: 20,
  totalPages: 1,
  hasNextPage: false,
  hasPrevPage: false,
};

const ACTIVE_STATUSES = new Set<JobStatus>([
  JobStatus.PENDING,
  JobStatus.ACTIVE,
]);

export default function JobsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  const jobsQuery = useQuery<SearchJobsApiResponse>({
    queryKey: ['search-jobs', page, limit],
    queryFn: () =>
      apiClient.get<SearchJobsApiResponse>('/discovery/jobs', {
        query: { page, limit },
      }),
    refetchInterval: query => {
      const jobs = query.state.data?.jobs ?? [];
      return jobs.some(job => ACTIVE_STATUSES.has(job.status)) ? 5000 : false;
    },
  });

  const retryMutation = useMutation({
    mutationFn: (jobId: string) =>
      apiClient.post<unknown>(`/discovery/jobs/${jobId}/retry`, {}),
    onMutate: jobId => {
      setRetryingJobId(jobId);
    },
    onSuccess: () => {
      toast.success('Search job re-queued for retry');
      void queryClient.invalidateQueries({ queryKey: ['search-jobs'] });
    },
    onError: error => {
      toast.error(
        isApiError(error) ? error.message : 'Failed to retry search job'
      );
    },
    onSettled: () => {
      setRetryingJobId(null);
    },
  });

  const jobs = jobsQuery.data?.jobs ?? [];
  const pagination =
    jobsQuery.data?.pagination ?? EMPTY_PAGINATION;

  function handleRetry(job: SearchJobDto) {
    retryMutation.mutate(job.id);
  }

  return (
    <div className="space-y-4">
      {jobsQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#522327] bg-[#381a1c]/70 px-4 py-3 text-xs text-[#fca5a5]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-[#f87171]" />
            <span>
              {isApiError(jobsQuery.error)
                ? jobsQuery.error.message
                : 'Failed to load search history from server.'}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void jobsQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : null}

      <JobsTable
        jobs={jobs}
        pagination={pagination}
        isLoading={jobsQuery.isLoading}
        retryingJobId={retryingJobId}
        onRetry={handleRetry}
        onPageChange={setPage}
      />
    </div>
  );
}
