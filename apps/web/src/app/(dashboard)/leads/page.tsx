'use client';

import type { LeadDto } from '@dokanmela/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BulkActionBar } from '@/components/leads/bulk-action-bar';
import {
  DEFAULT_LEAD_FILTERS,
  LeadFilterBar,
  type LeadFiltersState,
} from '@/components/leads/lead-filter-bar';
import {
  LeadsTable,
  type LeadSortField,
  type LeadsPaginationMeta,
  type SortDirection,
} from '@/components/leads/leads-table';
import { Button } from '@/components/ui/button';
import { apiClient, isApiError } from '@/lib/api-client';

interface LeadsApiResponse {
  leads: LeadDto[];
  pagination: LeadsPaginationMeta;
}

const EMPTY_PAGINATION: LeadsPaginationMeta = {
  total: 0,
  page: 1,
  limit: 25,
  totalPages: 1,
  hasNextPage: false,
  hasPrevPage: false,
};

export default function LeadsPage() {
  const [filters, setFilters] =
    useState<LeadFiltersState>(DEFAULT_LEAD_FILTERS);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [sortBy, setSortBy] = useState<LeadSortField>('totalScore');
  const [sortOrder, setSortOrder] = useState<SortDirection>('desc');
  const [selectedLeadsMap, setSelectedLeadsMap] = useState<
    Record<string, LeadDto>
  >({});

  const selectedIds = Object.keys(selectedLeadsMap);
  const selectedLeads = Object.values(selectedLeadsMap);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(filters.search.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [filters.search]);

  const queryParams = {
    page,
    limit,
    search: debouncedSearch || undefined,
    category: filters.category || undefined,
    status: filters.status || undefined,
    websiteStatus: filters.websiteStatus || undefined,
    minScore: filters.minScore,
    includeUnknown: filters.includeUnknown,
    sortBy,
    sortOrder,
  };

  const leadsQuery = useQuery<LeadsApiResponse>({
    queryKey: ['leads', queryParams],
    queryFn: () =>
      apiClient.get<LeadsApiResponse>('/leads', {
        query: queryParams,
      }),
  });

  const leads = leadsQuery.data?.leads ?? [];
  const pagination = leadsQuery.data?.pagination ?? {
    ...EMPTY_PAGINATION,
    page,
    limit,
  };

  function handleFiltersChange(patch: Partial<LeadFiltersState>) {
    setFilters(prev => ({ ...prev, ...patch }));
    setPage(1);
  }

  function handleResetFilters() {
    setFilters(DEFAULT_LEAD_FILTERS);
    setDebouncedSearch('');
    setPage(1);
    setSelectedLeadsMap({});
  }

  function handleSortChange(field: LeadSortField) {
    if (sortBy === field) {
      setSortOrder(prev => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(field);
      setSortOrder(
        field === 'totalScore' || field === 'createdAt' ? 'desc' : 'asc'
      );
    }
    setPage(1);
  }

  function handleToggleSelect(id: string) {
    const matched = leads.find(lead => lead.id === id);
    setSelectedLeadsMap(prev => {
      if (id in prev) {
        const next = { ...prev };
        delete next[id];
        return next;
      }
      if (!matched) {
        return prev;
      }
      return { ...prev, [id]: matched };
    });
  }

  function handleToggleSelectAll() {
    if (leads.length === 0) {
      return;
    }

    const allSelected = leads.every(lead => lead.id in selectedLeadsMap);
    setSelectedLeadsMap(prev => {
      const next = { ...prev };
      if (allSelected) {
        for (const lead of leads) {
          delete next[lead.id];
        }
      } else {
        for (const lead of leads) {
          next[lead.id] = lead;
        }
      }
      return next;
    });
  }

  return (
    <div className={selectedIds.length > 0 ? 'space-y-4 pb-24' : 'space-y-4'}>
      <LeadFilterBar
        filters={filters}
        onChange={handleFiltersChange}
        onReset={handleResetFilters}
      />

      {leadsQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#522327] bg-[#381a1c]/70 px-4 py-3 text-xs text-[#fca5a5]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-[#f87171]" />
            <span>
              {isApiError(leadsQuery.error)
                ? leadsQuery.error.message
                : 'Failed to load leads from server.'}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void leadsQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : null}

      <LeadsTable
        leads={leads}
        pagination={pagination}
        isLoading={leadsQuery.isLoading}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSortChange={handleSortChange}
        selectedIds={selectedIds}
        onToggleSelect={handleToggleSelect}
        onToggleSelectAll={handleToggleSelectAll}
        onPageChange={setPage}
        onLimitChange={nextLimit => {
          setLimit(nextLimit);
          setPage(1);
        }}
      />

      <BulkActionBar
        selectedLeads={selectedLeads}
        selectedIds={selectedIds}
        onClearSelection={() => setSelectedLeadsMap({})}
      />
    </div>
  );
}
