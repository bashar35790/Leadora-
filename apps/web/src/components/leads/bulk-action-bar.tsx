'use client';

import {
  LeadStatus,
  type BulkUpdateLeadStatusInput,
  type LeadDto,
} from '@dokanmela/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Download,
  FileSpreadsheet,
  Loader2,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { apiClient, isApiError } from '@/lib/api-client';
import { downloadLeadsCsv } from '@/lib/csv-export';

interface BulkUpdateResponse {
  status: LeadStatus;
  requestedCount: number;
  updatedCount: number;
  missingIds: string[];
}

interface SheetsExportResponse {
  exportHistoryId: string;
  spreadsheetId: string;
  sheetName: string;
  totalLeads: number;
  jobId: string;
  status: 'QUEUED';
}

interface BulkActionBarProps {
  selectedLeads: LeadDto[];
  selectedIds: string[];
  onClearSelection: () => void;
}

export function BulkActionBar({
  selectedLeads,
  selectedIds,
  onClearSelection,
}: BulkActionBarProps) {
  const queryClient = useQueryClient();
  const [targetStatus, setTargetStatus] = useState<LeadStatus>(
    LeadStatus.REVIEWED
  );
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const bulkStatusMutation = useMutation({
    mutationFn: (payload: BulkUpdateLeadStatusInput) =>
      apiClient.patch<BulkUpdateResponse, BulkUpdateLeadStatusInput>(
        '/leads/bulk',
        payload
      ),
    onSuccess: async result => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'overview'] }),
      ]);
      toast.success(
        `Updated ${result.updatedCount} lead${result.updatedCount === 1 ? '' : 's'} to ${result.status.replaceAll('_', ' ')}`
      );
      onClearSelection();
    },
    onError: error => {
      const message = isApiError(error)
        ? error.message
        : 'Failed to update selected leads.';
      toast.error(message);
    },
  });

  const sheetsExportMutation = useMutation({
    mutationFn: (payload: { leadIds: string[] }) =>
      apiClient.post<SheetsExportResponse, typeof payload>(
        '/leads/export/sheets',
        payload
      ),
    onSuccess: result => {
      toast.success(
        `Queued ${result.totalLeads} lead${result.totalLeads === 1 ? '' : 's'} for export to "${result.sheetName}"`,
        {
          description:
            'The worker appends the rows in the background. Check the spreadsheet shortly.',
        }
      );
      onClearSelection();
    },
    onError: error => {
      const message = isApiError(error)
        ? error.message
        : 'Failed to queue Google Sheets export.';
      toast.error(message);
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: (payload: { leadIds: string[] }) =>
      apiClient.delete<{ deletedCount: number }, { leadIds: string[] }>(
        '/leads',
        { body: payload }
      ),
    onSuccess: async result => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'overview'] }),
      ]);
      toast.success(
        `Deleted ${result.deletedCount} lead${result.deletedCount === 1 ? '' : 's'}`
      );
      setConfirmDeleteOpen(false);
      onClearSelection();
    },
    onError: error => {
      const message = isApiError(error)
        ? error.message
        : 'Failed to delete selected leads.';
      toast.error(message);
    },
  });

  const isBusy =
    bulkStatusMutation.isPending ||
    sheetsExportMutation.isPending ||
    bulkDeleteMutation.isPending;

  if (selectedIds.length === 0) {
    return null;
  }

  function handleApplyStatus() {
    bulkStatusMutation.mutate({
      leadIds: selectedIds,
      status: targetStatus,
    });
  }

  function handleExportCsv() {
    if (selectedLeads.length === 0) {
      toast.error('Selected leads are not loaded on the current page.');
      return;
    }
    downloadLeadsCsv(selectedLeads);
    toast.success(
      `Exported ${selectedLeads.length} lead${selectedLeads.length === 1 ? '' : 's'} to CSV`
    );
  }

  function handleExportSheets() {
    sheetsExportMutation.mutate({ leadIds: selectedIds });
  }

  return (
    <div
      role="region"
      aria-label="Bulk lead actions"
      className="fixed bottom-5 left-1/2 z-40 flex w-[calc(100%-2rem)] max-w-5xl -translate-x-1/2 flex-wrap items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-[#1a1c1b]/95 px-4 py-3 shadow-2xl backdrop-blur-md"
    >
      <div className="flex items-center gap-2.5">
        <span className="inline-flex items-center rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold tabular-nums text-primary-foreground">
          {selectedIds.length} selected
        </span>
        <span className="hidden text-xs text-muted-foreground sm:inline">
          Apply bulk status or export
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Bulk target status"
            value={targetStatus}
            onChange={e => setTargetStatus(e.target.value as LeadStatus)}
            disabled={isBusy}
            className="h-9 rounded-xl border border-white/10 bg-[#141615] px-3 text-xs text-foreground focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            {Object.values(LeadStatus).map(status => (
              <option key={status} value={status}>
                {status.replaceAll('_', ' ')}
              </option>
            ))}
          </select>

          <Button
            type="button"
            size="sm"
            onClick={handleApplyStatus}
            disabled={isBusy}
          >
            {bulkStatusMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            Change Status
          </Button>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleExportCsv}
          disabled={isBusy}
        >
          <Download className="h-3.5 w-3.5" />
          Export Selected to CSV
        </Button>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleExportSheets}
          disabled={isBusy}
          aria-busy={sheetsExportMutation.isPending}
        >
          {sheetsExportMutation.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FileSpreadsheet className="h-3.5 w-3.5" />
          )}
          Export to Google Sheets
        </Button>

        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => setConfirmDeleteOpen(true)}
          disabled={isBusy}
        >
          {bulkDeleteMutation.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Trash2 className="h-3.5 w-3.5" />
          )}
          Delete Selected
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Clear selection"
          onClick={onClearSelection}
          className="h-8 w-8 rounded-lg"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete selected leads?"
        description={`This will permanently delete ${selectedIds.length} selected lead${selectedIds.length === 1 ? '' : 's'} from your account. This action cannot be undone.`}
        confirmLabel="Delete Selected"
        isLoading={bulkDeleteMutation.isPending}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => bulkDeleteMutation.mutate({ leadIds: selectedIds })}
      />
    </div>
  );
}
