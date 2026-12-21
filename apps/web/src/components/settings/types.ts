export type ConnectionStatus = 'connected' | 'disconnected';
export type ProviderStatus = 'mock' | 'configured' | 'not_configured';

export interface ConnectionCheck {
  status: ConnectionStatus;
  latencyMs: number | null;
}

export interface SettingsProvidersStatus {
  gemini: ProviderStatus;
  grok?: ProviderStatus;
  openAiCompat?: ProviderStatus;
  braveSearch: ProviderStatus;
  googlePlaces: ProviderStatus;
  googleSheets: ProviderStatus;
}

export interface SettingsStatusDto {
  database: ConnectionCheck;
  redis: ConnectionCheck;
  providers: SettingsProvidersStatus;
  mockMode: boolean;
  timestamp: string;
}

export interface SheetsConfigDto {
  spreadsheetId: string;
  defaultSheetName: string;
}

export interface AppSettingsDto {
  outreachLanguage: 'bn' | 'en';
  sheetsConfig: SheetsConfigDto;
}

export interface SheetsTestResultDto {
  connected: boolean;
  mock: boolean;
  spreadsheetId: string;
  sheetName: string | null;
  title?: string | null;
  message?: string;
}
