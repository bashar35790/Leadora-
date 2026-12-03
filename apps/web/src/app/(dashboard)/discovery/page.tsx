'use client';

import { JobStatus, type SearchJobDto } from '@dokanmela/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { JobProgressCard } from '@/components/discovery/job-progress-card';
import { SearchForm } from '@/components/discovery/search-form';
import { apiClient } from '@/lib/api-client';

interface GetJobResponse {
  job?: SearchJobDto;
}

const TERMINAL_JOB_STATUSES = new Set<JobStatus>([
  JobStatus.COMPLETED,
  JobStatus.FAILED,
  JobStatus.CANCELLED,
]);

function DiscoveryPageContent() {
  const searchParams = useSearchParams();
  const initialJobId = searchParams.get('jobId');
  const [activeJob, setActiveJob] = useState<SearchJobDto | null>(null);
  const trackedJobId = activeJob?.id ?? initialJobId;

  const jobQuery = useQuery<SearchJobDto>({
    queryKey: ['discovery-job', trackedJobId],
    queryFn: async () => {
      const result = await apiClient.get<GetJobResponse | SearchJobDto>(
        `/discovery/jobs/${trackedJobId}`
      );
      return 'id' in result ? result : (result.job as SearchJobDto);
    },
    enabled: Boolean(trackedJobId),
    refetchInterval: query => {
      const current = query.state.data ?? activeJob;
      if (!current) {
        return 2000;
      }
      return TERMINAL_JOB_STATUSES.has(current.status) ? false : 2000;
    },
  });

  const displayedJob = jobQuery.data ?? activeJob;
  const isPolling = Boolean(
    displayedJob && !TERMINAL_JOB_STATUSES.has(displayedJob.status)
  );

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      <div className="lg:col-span-7">
        <SearchForm onJobCreated={job => setActiveJob(job)} />
      </div>

      <div className="lg:col-span-5">
        <JobProgressCard job={displayedJob} isPolling={isPolling} />
      </div>
    </div>
  );
}

export default function DiscoveryPage() {
  return (
    <Suspense
      fallback={
        <div className="h-96 animate-pulse rounded-2xl bg-surface-card" />
      }
    >
      <DiscoveryPageContent />
    </Suspense>
  );
}
