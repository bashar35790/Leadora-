'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  createLeadNoteSchema,
  type CreateLeadNoteInput,
  type LeadNoteDto,
} from '@dokanmela/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, MessageSquarePlus, Send, User } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiClient, isApiError } from '@/lib/api-client';

interface LeadNotesResponse {
  notes: LeadNoteDto[];
}

interface CreateLeadNoteResponse {
  note: LeadNoteDto;
}

function formatNoteDate(dateValue: Date | string): string {
  const date = typeof dateValue === 'string' ? new Date(dateValue) : dateValue;
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LeadNotesSection({ leadId }: { leadId: string }) {
  const queryClient = useQueryClient();

  const notesQuery = useQuery<LeadNotesResponse>({
    queryKey: ['lead-notes', leadId],
    queryFn: () => apiClient.get<LeadNotesResponse>(`/leads/${leadId}/notes`),
    enabled: Boolean(leadId),
  });

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<CreateLeadNoteInput>({
    resolver: zodResolver(createLeadNoteSchema),
    defaultValues: { text: '' },
  });

  const noteTextValue = watch('text') ?? '';

  const createNoteMutation = useMutation({
    mutationFn: (payload: CreateLeadNoteInput) =>
      apiClient.post<CreateLeadNoteResponse, CreateLeadNoteInput>(
        `/leads/${leadId}/notes`,
        payload
      ),
    onSuccess: async result => {
      queryClient.setQueryData<LeadNotesResponse>(
        ['lead-notes', leadId],
        previous => ({
          notes: [result.note, ...(previous?.notes ?? [])],
        })
      );
      reset({ text: '' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['lead-notes', leadId] }),
        queryClient.invalidateQueries({ queryKey: ['lead-activity', leadId] }),
      ]);
      toast.success('Note added');
    },
    onError: error => {
      toast.error(
        isApiError(error) ? error.message : 'Unable to save lead note'
      );
    },
  });

  const notes = notesQuery.data?.notes ?? [];

  function onSubmit(values: CreateLeadNoteInput) {
    createNoteMutation.mutate(values);
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-4 w-4 text-primary" />
          <CardTitle>Sales Notes ({notes.length})</CardTitle>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-2.5">
          <textarea
            aria-label="Add a sales note"
            rows={3}
            placeholder="Record call outcome, WhatsApp response, or follow-up plan (English or Bangla)..."
            className="w-full rounded-xl border border-white/10 bg-[#141615] px-3.5 py-2.5 text-sm text-foreground placeholder:text-[#6b726e] focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
            {...register('text')}
          />

          <div className="flex items-center justify-between gap-2">
            <div>
              {errors.text ? (
                <p className="text-xs text-[#f87171]">{errors.text.message}</p>
              ) : (
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {noteTextValue.length} / 2000
                </span>
              )}
            </div>

            <Button
              type="submit"
              size="sm"
              disabled={createNoteMutation.isPending}
            >
              {createNoteMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5" />
              )}
              Add Note
            </Button>
          </div>
        </form>

        <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
          {notesQuery.isLoading ? (
            <div className="h-24 animate-pulse rounded-xl bg-[#151716]" />
          ) : notes.length === 0 ? (
            <div className="rounded-xl border border-white/[0.05] bg-[#151716] px-4 py-5 text-center text-xs text-muted-foreground">
              No sales notes yet. Add the first outreach note above.
            </div>
          ) : (
            notes.map(note => (
              <div
                key={note.id}
                className="rounded-xl border border-white/[0.06] bg-[#151716] p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#d4d8d5]">
                    <User className="h-3 w-3 text-primary" />
                    {note.user?.name || note.user?.email || 'Team Member'}
                  </span>
                  <span>{formatNoteDate(note.createdAt)}</span>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#e4e7e5]">
                  {note.text}
                </p>
              </div>
            ))
          )}
        </div>
      </CardContent>
    </Card>
  );
}
