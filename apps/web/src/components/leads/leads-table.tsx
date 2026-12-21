'use client';

import type { LeadDto } from '@dokanmela/shared';
import {
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Phone,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import {
  LeadStatusBadge,
  WebsiteStatusBadge,
} from '@/components/leads/lead-status-badge';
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
import { cn } from '@/lib/utils';

export type LeadSortField =
  'totalScore' | 'createdAt' | 'businessName' | 'status';
export type SortDirection = 'asc' | 'desc';

export interface LeadsPaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

interface LeadsTableProps {
  leads: LeadDto[];
  pagination: LeadsPaginationMeta;
  isLoading: boolean;
  sortBy: LeadSortField;
  sortOrder: SortDirection;
  onSortChange: (field: LeadSortField) => void;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  onPageChange: (page: number) => void;
  onLimitChange: (limit: number) => void;
  onDeleteLead?: (lead: LeadDto) => void;
  onDeleteAllLeads?: () => void;
  isDeletingAll?: boolean;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'LD';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

function SortIcon({
  field,
  activeField,
  direction,
}: {
  field: LeadSortField;
  activeField: LeadSortField;
  direction: SortDirection;
}) {
  if (field !== activeField) {
    return <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />;
  }
  return direction === 'asc' ? (
    <ArrowUp className="h-3.5 w-3.5 text-primary" />
  ) : (
    <ArrowDown className="h-3.5 w-3.5 text-primary" />
  );
}

export function LeadsTable({
  leads,
  pagination,
  isLoading,
  sortBy,
  sortOrder,
  onSortChange,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onPageChange,
  onLimitChange,
  onDeleteLead,
  onDeleteAllLeads,
  isDeletingAll = false,
}: LeadsTableProps) {
  const selectedSet = new Set(selectedIds);
  const allVisibleSelected =
    leads.length > 0 && leads.every(lead => selectedSet.has(lead.id));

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
          <CardTitle>Discovered Leads</CardTitle>
          <span className="rounded-md bg-surface-elevated px-2.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
            {pagination.total.toLocaleString()} total
          </span>
          {selectedIds.length > 0 ? (
            <span className="rounded-md bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary">
              {selectedIds.length} selected
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          {onDeleteAllLeads ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={pagination.total === 0 || isLoading || isDeletingAll}
              onClick={onDeleteAllLeads}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete All Leads
            </Button>
          ) : null}

          <div className="flex items-center gap-2">
            <span>Rows per page</span>
            <select
              aria-label="Rows per page"
              value={String(pagination.limit)}
              onChange={e => onLimitChange(Number(e.target.value))}
              className="h-8 rounded-lg border border-white/10 bg-[#141615] px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            >
              <option value="10">10</option>
              <option value="25">25</option>
              <option value="50">50</option>
            </select>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <input
                  type="checkbox"
                  aria-label="Select all visible leads"
                  checked={allVisibleSelected}
                  onChange={onToggleSelectAll}
                  className="h-4 w-4 rounded border-white/20 bg-[#141615] accent-[#b8f22e]"
                />
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  onClick={() => onSortChange('businessName')}
                  className="inline-flex items-center gap-1.5 font-medium transition-colors hover:text-white"
                >
                  <span>Business</span>
                  <SortIcon
                    field="businessName"
                    activeField={sortBy}
                    direction={sortOrder}
                  />
                </button>
              </TableHead>
              <TableHead>
                <button
                  type="button"
                  onClick={() => onSortChange('totalScore')}
                  className="inline-flex items-center gap-1.5 font-medium transition-colors hover:text-white"
                >
                  <span>Score</span>
                  <SortIcon
                    field="totalScore"
                    activeField={sortBy}
                    direction={sortOrder}
                  />
                </button>
              </TableHead>
              <TableHead>Category &amp; City</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Facebook</TableHead>
              <TableHead>Website Status</TableHead>
              <TableHead>
                <button
                  type="button"
                  onClick={() => onSortChange('status')}
                  className="inline-flex items-center gap-1.5 font-medium transition-colors hover:text-white"
                >
                  <span>Status</span>
                  <SortIcon
                    field="status"
                    activeField={sortBy}
                    direction={sortOrder}
                  />
                </button>
              </TableHead>
              <TableHead className="text-right">Details</TableHead>
            </TableRow>
          </TableHeader>

          <TableBody>
            {isLoading ? (
              Array.from({ length: 5 }).map((_, index) => (
                <TableRow key={`skeleton-${index}`}>
                  <TableCell colSpan={9}>
                    <div className="h-8 w-full animate-pulse rounded-lg bg-surface-elevated/60" />
                  </TableCell>
                </TableRow>
              ))
            ) : leads.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="py-12 text-center text-xs text-muted-foreground"
                >
                  No leads match the selected filters. Try lowering the score
                  threshold or resetting filters.
                </TableCell>
              </TableRow>
            ) : (
              leads.map(lead => {
                const isSelected = selectedSet.has(lead.id);
                return (
                  <TableRow
                    key={lead.id}
                    data-state={isSelected ? 'selected' : undefined}
                  >
                    <TableCell>
                      <input
                        type="checkbox"
                        aria-label={`Select ${lead.businessName}`}
                        checked={isSelected}
                        onChange={() => onToggleSelect(lead.id)}
                        className="h-4 w-4 rounded border-white/20 bg-[#141615] accent-[#b8f22e]"
                      />
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/leads/${lead.id}`}
                        className="flex items-center gap-2.5 font-medium text-white transition-colors hover:text-primary"
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-[11px] font-semibold text-white">
                          {getInitials(lead.businessName)}
                        </span>
                        <span className="max-w-[220px] truncate">
                          {lead.businessName}
                        </span>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          'font-semibold tabular-nums',
                          lead.totalScore >= 75 ? 'text-primary' : 'text-white'
                        )}
                      >
                        {lead.totalScore}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs text-[#e4e7e5]">
                        {lead.category}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {lead.city || lead.location}
                      </div>
                    </TableCell>
                    <TableCell>
                      {lead.normalizedPhone ? (
                        <span className="inline-flex items-center gap-1.5 text-xs tabular-nums text-[#d4d8d5]">
                          <Phone className="h-3 w-3 text-primary" />
                          {lead.normalizedPhone}
                        </span>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {lead.facebookUrl ? (
                        <a
                          href={lead.facebookUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-[#38bdf8] hover:underline"
                        >
                          <span>Page</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <WebsiteStatusBadge status={lead.websiteStatus} />
                    </TableCell>
                    <TableCell>
                      <LeadStatusBadge status={lead.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center justify-end gap-1">
                        <Button asChild variant="ghost" size="sm">
                          <Link href={`/leads/${lead.id}`}>View</Link>
                        </Button>
                        {onDeleteLead ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Delete ${lead.businessName}`}
                            onClick={() => onDeleteLead(lead)}
                            className="px-2 text-muted-foreground hover:bg-destructive/15 hover:text-[#fca5a5]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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

        {/* Pagination Controls */}
        <div className="flex flex-col items-center justify-between gap-3 border-t border-white/[0.06] pt-4 text-xs text-muted-foreground sm:flex-row">
          <div className="tabular-nums">
            Showing <span className="font-medium text-white">{startItem}</span>–
            <span className="font-medium text-white">{endItem}</span> of{' '}
            <span className="font-medium text-white">
              {pagination.total.toLocaleString()}
            </span>{' '}
            leads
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
