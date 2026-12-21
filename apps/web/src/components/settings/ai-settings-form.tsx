'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, Loader2, Languages, Lock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import { apiClient, isApiError } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import type { AppSettingsDto } from '@/components/settings/types';

const LANGUAGE_OPTIONS: Array<{
  value: 'bn' | 'en';
  title: string;
  native: string;
  description: string;
}> = [
  {
    value: 'bn',
    title: 'Bangla',
    native: 'বাংলা',
    description: 'Outreach scripts written in Bangla for local merchants.',
  },
  {
    value: 'en',
    title: 'English',
    native: 'English',
    description: 'Outreach scripts written in English for corporate brands.',
  },
];

export function AiSettingsForm() {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [language, setLanguage] = useState<'bn' | 'en'>('bn');

  const settingsQuery = useQuery<AppSettingsDto>({
    queryKey: ['settings', 'app'],
    queryFn: () => apiClient.get<AppSettingsDto>('/settings/app'),
  });

  const savedLanguage = settingsQuery.data?.outreachLanguage ?? 'bn';

  useEffect(() => {
    if (settingsQuery.data) {
      setLanguage(settingsQuery.data.outreachLanguage);
    }
  }, [settingsQuery.data]);

  const updateMutation = useMutation({
    mutationFn: (nextLanguage: 'bn' | 'en') =>
      apiClient.put<AppSettingsDto, { outreachLanguage: 'bn' | 'en' }>(
        '/settings/app',
        { outreachLanguage: nextLanguage }
      ),
    onSuccess: data => {
      setLanguage(data.outreachLanguage);
      void queryClient.invalidateQueries({ queryKey: ['settings', 'app'] });
      toast.success('AI outreach language updated');
    },
    onError: error => {
      toast.error(
        isApiError(error) ? error.message : 'Failed to update outreach language'
      );
    },
  });

  const isDirty = language !== savedLanguage;

  if (settingsQuery.isLoading) {
    return (
      <Card>
        <CardContent className="p-5">
          <div className="h-40 animate-pulse rounded-xl bg-surface-elevated/60" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex items-center gap-2">
          <Languages className="h-4 w-4 text-primary" />
          <CardTitle>AI Outreach Language</CardTitle>
        </div>
        <CardDescription>
          Choose the language DokanMela AI uses when generating qualification
          pitches and recommended outreach angles.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {settingsQuery.isError ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-[#522327] bg-[#381a1c]/70 px-3.5 py-3 text-xs text-[#fca5a5]"
          >
            <AlertCircle className="h-4 w-4 text-[#f87171]" />
            <span>
              {isApiError(settingsQuery.error)
                ? settingsQuery.error.message
                : 'Unable to load application settings.'}
            </span>
          </div>
        ) : null}

        <div
          role="radiogroup"
          aria-label="AI outreach language"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        >
          {LANGUAGE_OPTIONS.map(option => {
            const isActive = language === option.value;

            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={isActive}
                disabled={!isAdmin || updateMutation.isPending}
                onClick={() => setLanguage(option.value)}
                className={cn(
                  'flex items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
                  isActive
                    ? 'border-primary/50 bg-primary/10'
                    : 'border-white/[0.06] bg-[#151716] hover:border-white/15'
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                    isActive
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-white/25'
                  )}
                >
                  {isActive ? <Check className="h-3 w-3" /> : null}
                </span>
                <span className="space-y-0.5">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    {option.title}
                    <span className="text-[11px] font-normal text-muted-foreground">
                      {option.native}
                    </span>
                  </span>
                  <span className="block text-[11px] leading-relaxed text-muted-foreground">
                    {option.description}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {!isAdmin ? (
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-[#151716] px-3.5 py-2.5 text-[11px] text-muted-foreground">
            <Lock className="h-3.5 w-3.5" />
            <span>Only administrators can change application settings.</span>
          </div>
        ) : null}

        <div className="flex items-center justify-end">
          <Button
            type="button"
            onClick={() => updateMutation.mutate(language)}
            disabled={
              !isAdmin ||
              !isDirty ||
              updateMutation.isPending ||
              Boolean(settingsQuery.isError)
            }
          >
            {updateMutation.isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : isDirty ? (
              'Save Language'
            ) : (
              'Saved'
            )}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
