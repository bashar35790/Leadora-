'use client';

import { AiSettingsForm } from '@/components/settings/ai-settings-form';
import { ApiHealthPills } from '@/components/settings/api-health-pills';
import { SheetsConfigForm } from '@/components/settings/sheets-config-form';

export default function SettingsPage() {
  return (
    <div className="space-y-5">
      <ApiHealthPills />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <AiSettingsForm />
        <SheetsConfigForm />
      </div>
    </div>
  );
}
