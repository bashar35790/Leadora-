'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Lock,
  PlugZap,
  Save,
  Sheet,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { apiClient, isApiError } from '@/lib/api-client';
import type {
  AppSettingsDto,
  SheetsTestResultDto,
} from '@/components/settings/types';

export function SheetsConfigForm() {
  const queryClient = useQueryClient();
  const { isAdmin } = useAuth();
  const [spreadsheetId, setSpreadsheetId] = useState('');
  const [defaultSheetName, setDefaultSheetName] = useState('Leads');

  const settingsQuery = useQuery<AppSettingsDto>({
    queryKey: ['settings', 'app'],
    queryFn: () => apiClient.get<AppSettingsDto>('/settings/app'),
  });

  const savedConfig = settingsQuery.data?.sheetsConfig;

  useEffect(() => {
    if (settingsQuery.data) {
      setSpreadsheetId(settingsQuery.data.sheetsConfig.spreadsheetId);
      setDefaultSheetName(
        settingsQuery.data.sheetsConfig.defaultSheetName || 'Leads'
      );
    }
  }, [settingsQuery.data]);

  const updateMutation = useMutation({
    mutationFn: (payload: {
      sheetsSpreadsheetId: string;
      sheetsDefaultSheetName: string;
    }) =>
      apiClient.put<AppSettingsDto, typeof payload>('/settings/app', payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['settings', 'app'] });
      toast.success('Google Sheets configuration saved');
    },
    onError: error => {
      toast.error(
        isApiError(error)
          ? error.message
          : 'Failed to save Sheets configuration'
      );
    },
  });

  const testMutation = useMutation({
    mutationFn: (payload: { spreadsheetId: string; sheetName?: string }) =>
      apiClient.post<SheetsTestResultDto, typeof payload>(
        '/settings/sheets/test',
        payload
      ),
  });

  const trimmedSpreadsheetId = spreadsheetId.trim();
  const trimmedSheetName = defaultSheetName.trim();

  const isDirty =
    trimmedSpreadsheetId !== (savedConfig?.spreadsheetId ?? '') ||
    trimmedSheetName !== (savedConfig?.defaultSheetName ?? 'Leads');

  const canTest = trimmedSpreadsheetId.length >= 5;

  function handleSpreadsheetIdChange(value: string) {
    setSpreadsheetId(value);
    testMutation.reset();
  }

  function handleSheetNameChange(value: string) {
    setDefaultSheetName(value);
    testMutation.reset();
  }

  function handleTestConnection() {
    if (!canTest) {
      toast.error('Enter a valid Google Spreadsheet ID first');
      return;
    }

    testMutation.mutate({
      spreadsheetId: trimmedSpreadsheetId,
      sheetName: trimmedSheetName || undefined,
    });
  }

  function handleSave() {
    updateMutation.mutate({
      sheetsSpreadsheetId: trimmedSpreadsheetId,
      sheetsDefaultSheetName: trimmedSheetName,
    });
  }

  if (settingsQuery.isLoading) {
    return (
      <Card>
        <CardContent className="p-5">
          <div className="h-40 animate-pulse rounded-xl bg-surface-elevated/60" />
        </CardContent>
      </Card>
    );
  }

  const testResult = testMutation.data;

  return (
    <Card>
      <CardHeader className="pb-4">
        <div className="flex items-center gap-2">
          <Sheet className="h-4 w-4 text-primary" />
          <CardTitle>Google Sheets Export</CardTitle>
        </div>
        <CardDescription>
          Configure the default spreadsheet used for lead exports. Members can
          test connectivity; only administrators can save changes.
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

        <div className="space-y-1.5">
          <label
            htmlFor="spreadsheet-id"
            className="block text-xs font-medium text-[#d4d8d5]"
          >
            Spreadsheet ID
          </label>
          <Input
            id="spreadsheet-id"
            value={spreadsheetId}
            onChange={event => handleSpreadsheetIdChange(event.target.value)}
            disabled={!isAdmin || updateMutation.isPending}
            placeholder="1AbC...GoogleSpreadsheetId"
            className="font-mono text-xs"
            autoComplete="off"
            spellCheck={false}
          />
          <p className="text-[11px] text-muted-foreground">
            Found in the spreadsheet URL:{' '}
            <span className="font-mono">
              docs.google.com/spreadsheets/d/&lt;ID&gt;/edit
            </span>
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="default-sheet-name"
            className="block text-xs font-medium text-[#d4d8d5]"
          >
            Default Sheet Name
          </label>
          <Input
            id="default-sheet-name"
            value={defaultSheetName}
            onChange={event => handleSheetNameChange(event.target.value)}
            disabled={!isAdmin || updateMutation.isPending}
            placeholder="Leads"
            autoComplete="off"
          />
        </div>

        {testMutation.isError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-[#522327] bg-[#381a1c]/80 px-3.5 py-3 text-xs text-[#fca5a5]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#f87171]" />
            <span>
              {isApiError(testMutation.error)
                ? testMutation.error.message
                : 'Connection test failed.'}
            </span>
          </div>
        ) : null}

        {testResult ? (
          <div className="flex items-start gap-2 rounded-xl border border-[#1e4627] bg-[#14331b]/60 px-3.5 py-3 text-xs text-[#86efac]">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#4ade80]" />
            <div className="space-y-1">
              <div className="flex items-center gap-2 font-medium">
                <span>Connection successful</span>
                {testResult.mock ? (
                  <Badge variant="info" className="text-[10px]">
                    Mock
                  </Badge>
                ) : null}
              </div>
              <p className="text-[11px] text-[#bbf7d0]">
                {testResult.title
                  ? `Spreadsheet: ${testResult.title}`
                  : (testResult.message ??
                    `Verified access to ${testResult.spreadsheetId}`)}
              </p>
            </div>
          </div>
        ) : null}

        {!isAdmin ? (
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-[#151716] px-3.5 py-2.5 text-[11px] text-muted-foreground">
            <Lock className="h-3.5 w-3.5" />
            <span>Only administrators can save Sheets configuration.</span>
          </div>
        ) : null}

        <div className="flex flex-col-reverse items-stretch gap-2 sm:flex-row sm:items-center sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            onClick={handleTestConnection}
            disabled={!canTest || testMutation.isPending}
          >
            {testMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <PlugZap className="h-4 w-4" />
            )}
            Test Connection
          </Button>

          <Button
            type="button"
            onClick={handleSave}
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
            ) : (
              <>
                <Save className="h-4 w-4" />
                Save Changes
              </>
            )}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
