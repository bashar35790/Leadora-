'use client';

import type { LeadDto } from '@dokanmela/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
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
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { useAuth } from '@/hooks/use-auth';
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
  const { user } = useAuth();
  const queryClient = useQueryClient();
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
  const [leadToDelete, setLeadToDelete] = useState<LeadDto | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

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
    queryKey: ['leads', user?.id ?? null, queryParams],
    queryFn: () =>
      apiClient.get<LeadsApiResponse>('/leads', {
        query: queryParams,
      }),
  });

  const deleteLeadMutation = useMutation({
    mutationFn: (id: string) =>
      apiClient.delete<{ deletedCount: number; leadId: string }>(
        `/leads/${id}`
      ),
    onSuccess: async (_result, deletedId) => {
      setSelectedLeadsMap(prev => {
        if (!(deletedId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[deletedId];
        return next;
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'overview'] }),
      ]);
      toast.success('Lead deleted');
      setLeadToDelete(null);
    },
    onError: error => {
      toast.error(isApiError(error) ? error.message : 'Failed to delete lead.');
    },
  });

  const deleteAllLeadsMutation = useMutation({
    mutationFn: () => apiClient.delete<{ deletedCount: number }>('/leads'),
    onSuccess: async result => {
      setSelectedLeadsMap({});
      setPage(1);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'overview'] }),
      ]);
      toast.success(
        `Deleted ${result.deletedCount} lead${result.deletedCount === 1 ? '' : 's'}`
      );
      setConfirmDeleteAll(false);
    },
    onError: error => {
      toast.error(
        isApiError(error) ? error.message : 'Failed to delete leads.'
      );
    },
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
        onDeleteLead={lead => setLeadToDelete(lead)}
        onDeleteAllLeads={() => setConfirmDeleteAll(true)}
        isDeletingAll={deleteAllLeadsMutation.isPending}
      />

      <BulkActionBar
        selectedLeads={selectedLeads}
        selectedIds={selectedIds}
        onClearSelection={() => setSelectedLeadsMap({})}
      />

      <ConfirmDialog
        open={Boolean(leadToDelete)}
        title="Delete lead?"
        description={
          leadToDelete
            ? `This will permanently remove "${leadToDelete.businessName}" along with its contacts, notes, scores, and AI qualification history. This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete Lead"
        isLoading={deleteLeadMutation.isPending}
        onCancel={() => setLeadToDelete(null)}
        onConfirm={() => {
          if (leadToDelete) {
            deleteLeadMutation.mutate(leadToDelete.id);
          }
        }}
      />

      <ConfirmDialog
        open={confirmDeleteAll}
        title="Delete all your leads?"
        description={`This will permanently delete all ${pagination.total.toLocaleString()} lead${pagination.total === 1 ? '' : 's'} belonging to your account, including contacts, notes, and AI qualifications. This action cannot be undone.`}
        confirmLabel="Delete All Leads"
        isLoading={deleteAllLeadsMutation.isPending}
        onCancel={() => setConfirmDeleteAll(false)}
        onConfirm={() => deleteAllLeadsMutation.mutate()}
      />
    </div>
  );
}
