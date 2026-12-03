'use client';

import type { LeadDto } from '@dokanmela/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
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
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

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
    setSelectedIds([]);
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
    setSelectedIds(prev =>
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  }

  function handleToggleSelectAll() {
    const visibleIds = leads.map(lead => lead.id);
    if (visibleIds.length === 0) {
      return;
    }

    const selectedSet = new Set(selectedIds);
    const allSelected = visibleIds.every(id => selectedSet.has(id));

    if (allSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIds(prev => prev.filter(id => !visibleSet.has(id)));
    } else {
      const next = new Set(selectedIds);
      for (const id of visibleIds) {
        next.add(id);
      }
      setSelectedIds(Array.from(next));
    }
  }

  return (
    <div className="space-y-4">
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
    </div>
  );
}
