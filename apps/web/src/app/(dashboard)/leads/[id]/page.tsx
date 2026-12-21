'use client';

import {
  LeadStatus,
  type LeadDto,
  type UpdateLeadStatusInput,
} from '@dokanmela/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  MapPin,
  Tag,
  Trash2,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { ActivityTimeline } from '@/components/leads/activity-timeline';
import { AiQualificationCard } from '@/components/leads/ai-qualification-card';
import { ContactCard } from '@/components/leads/contact-card';
import { LeadNotesSection } from '@/components/leads/lead-notes-section';
import {
  LeadStatusBadge,
  WebsiteStatusBadge,
} from '@/components/leads/lead-status-badge';
import { ScoreBreakdownCard } from '@/components/leads/score-breakdown-card';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { apiClient, isApiError } from '@/lib/api-client';

interface LeadDetailResponse {
  lead: LeadDto;
}

export default function LeadDetailsPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const leadId = params?.id ?? '';
  const queryClient = useQueryClient();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const leadQuery = useQuery<LeadDetailResponse>({
    queryKey: ['lead', leadId],
    queryFn: () => apiClient.get<LeadDetailResponse>(`/leads/${leadId}`),
    enabled: Boolean(leadId),
  });

  const statusMutation = useMutation({
    mutationFn: (payload: UpdateLeadStatusInput) =>
      apiClient.patch<{ lead: LeadDto }, UpdateLeadStatusInput>(
        `/leads/${leadId}`,
        payload
      ),
    onSuccess: async result => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['lead', leadId] }),
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'overview'] }),
      ]);
      toast.success(
        `Lead status updated to ${result.lead.status.replaceAll('_', ' ')}`
      );
    },
    onError: error => {
      toast.error(
        isApiError(error) ? error.message : 'Failed to update lead status'
      );
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () =>
      apiClient.delete<{ deletedCount: number; leadId: string }>(
        `/leads/${leadId}`
      ),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['leads'] }),
        queryClient.invalidateQueries({ queryKey: ['analytics', 'overview'] }),
      ]);
      queryClient.removeQueries({ queryKey: ['lead', leadId] });
      toast.success('Lead deleted');
      setConfirmDeleteOpen(false);
      router.replace('/leads');
    },
    onError: error => {
      toast.error(isApiError(error) ? error.message : 'Failed to delete lead');
    },
  });

  if (leadQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-20 animate-pulse rounded-2xl bg-surface-card" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="h-96 animate-pulse rounded-2xl bg-surface-card lg:col-span-5" />
          <div className="h-96 animate-pulse rounded-2xl bg-surface-card lg:col-span-7" />
        </div>
      </div>
    );
  }

  if (leadQuery.isError || !leadQuery.data?.lead) {
    return (
      <div className="space-y-4">
        <Button asChild variant="secondary" size="sm">
          <Link href="/leads">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Leads
          </Link>
        </Button>

        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#522327] bg-[#381a1c]/70 px-5 py-4 text-sm text-[#fca5a5]"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 text-[#f87171]" />
            <span>
              {isApiError(leadQuery.error)
                ? leadQuery.error.message
                : 'Lead profile could not be loaded.'}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void leadQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const lead = leadQuery.data.lead;

  return (
    <div className="space-y-5">
      {/* Top Profile Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-white/[0.07] bg-surface-card p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Button
            asChild
            variant="ghost"
            size="sm"
            className="-ml-2 h-7 px-2 text-xs"
          >
            <Link href="/leads">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Leads
            </Link>
          </Button>

          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-semibold tracking-tight text-white">
              {lead.businessName}
            </h2>
            <LeadStatusBadge status={lead.status} />
            <WebsiteStatusBadge status={lead.websiteStatus} />
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Tag className="h-3.5 w-3.5 text-primary" />
              {lead.category}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-primary" />
              {lead.address || lead.city || lead.location}
            </span>
          </div>
        </div>

        {/* Inline Lead Status Updater & Delete */}
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
          {statusMutation.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
          ) : null}
          <select
            aria-label="Lead status"
            value={lead.status}
            disabled={statusMutation.isPending || deleteMutation.isPending}
            onChange={e =>
              statusMutation.mutate({ status: e.target.value as LeadStatus })
            }
            className="h-9 rounded-xl border border-white/10 bg-[#141615] px-3 text-xs font-medium text-foreground focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
          >
            {Object.values(LeadStatus).map(status => (
              <option key={status} value={status}>
                {status.replaceAll('_', ' ')}
              </option>
            ))}
          </select>

          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={deleteMutation.isPending || statusMutation.isPending}
            onClick={() => setConfirmDeleteOpen(true)}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete Lead
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete lead?"
        description={`This will permanently remove "${lead.businessName}" along with its contacts, notes, scores, and AI qualification history. This action cannot be undone.`}
        confirmLabel="Delete Lead"
        isLoading={deleteMutation.isPending}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate()}
      />

      {/* Main Detail Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-5 lg:col-span-5">
          <ScoreBreakdownCard
            totalScore={lead.totalScore}
            scoreBreakdown={lead.scoreBreakdown}
          />

          <ContactCard
            contacts={lead.contacts}
            sources={lead.sources}
            facebookUrl={lead.facebookUrl}
            hasActiveFacebook={lead.hasActiveFacebook}
            normalizedPhone={lead.normalizedPhone}
            websiteUrl={lead.websiteUrl}
            websiteStatus={lead.websiteStatus}
          />
        </div>

        <div className="space-y-5 lg:col-span-7">
          <AiQualificationCard
            aiQualification={lead.aiQualification}
            qualificationStatus={lead.qualificationStatus}
          />
          <LeadNotesSection leadId={lead.id} />
          <ActivityTimeline leadId={lead.id} />
        </div>
      </div>
    </div>
  );
}
