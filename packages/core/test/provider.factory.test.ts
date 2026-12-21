import { describe, expect, it } from 'vitest';
import {
  ProviderFactory,
  ProviderNotRegisteredError,
  createProviderFactory,
  hasBraveSearchApiKey,
  hasGeminiApiKey,
  hasGooglePlacesApiKey,
  hasGoogleSheetsCredentials,
  parseUseMockProviders,
  providerEnvironmentFromProcessEnv,
  type ProviderEnvironment,
  type ProviderFactoryRegistry,
} from '../src/providers/provider.factory.js';
import type { DiscoveryProvider } from '../src/providers/discovery/discovery.interface.js';
import type { WebSearchProvider } from '../src/providers/search/search.interface.js';
import type { AiQualificationProvider } from '../src/providers/ai/ai.interface.js';
import type { SheetsProvider } from '../src/providers/sheets/sheets.interface.js';

const mockDiscovery: DiscoveryProvider = {
  name: 'MOCK_DISCOVERY',
  search: async () => ({
    provider: 'MOCK_DISCOVERY',
    businesses: [],
    fetchedAt: new Date(),
  }),
};

const realDiscovery: DiscoveryProvider = {
  name: 'GOOGLE_PLACES',
  search: async () => ({
    provider: 'GOOGLE_PLACES',
    businesses: [],
    fetchedAt: new Date(),
  }),
};

const mockSearch: WebSearchProvider = {
  name: 'MOCK_SEARCH',
  search: async () => ({
    provider: 'MOCK_SEARCH',
    query: '',
    results: [],
    fetchedAt: new Date(),
  }),
};

const realSearch: WebSearchProvider = {
  name: 'BRAVE_SEARCH',
  search: async () => ({
    provider: 'BRAVE_SEARCH',
    query: '',
    results: [],
    fetchedAt: new Date(),
  }),
};

const mockAi: AiQualificationProvider = {
  name: 'MOCK_AI',
  qualify: async () => ({
    businessSummary: '',
    identifiedProducts: [],
    hasProductShowcase: false,
    productEvidenceSnippet: null,
    productEvidenceUrl: null,
    hasOnlineOrdering: false,
    orderingEvidenceSnippet: null,
    orderingEvidenceUrl: null,
    dokanMelaFitPitch: '',
    recommendedOutreach: '',
    outreachLanguage: 'bn',
  }),
};

const realAi: AiQualificationProvider = {
  name: 'GEMINI',
  qualify: async () => ({
    businessSummary: '',
    identifiedProducts: [],
    hasProductShowcase: false,
    productEvidenceSnippet: null,
    productEvidenceUrl: null,
    hasOnlineOrdering: false,
    orderingEvidenceSnippet: null,
    orderingEvidenceUrl: null,
    dokanMelaFitPitch: '',
    recommendedOutreach: '',
    outreachLanguage: 'bn',
  }),
};

const mockSheets: SheetsProvider = {
  name: 'MOCK_SHEETS',
  testConnection: async () => ({
    provider: 'MOCK_SHEETS',
    connected: true,
    mock: true,
    spreadsheetId: '',
  }),
  appendRows: async () => ({
    provider: 'MOCK_SHEETS',
    spreadsheetId: '',
    sheetName: '',
    updatedRows: 0,
    mock: true,
  }),
};

const realSheets: SheetsProvider = {
  name: 'GOOGLE_SHEETS',
  testConnection: async () => ({
    provider: 'GOOGLE_SHEETS',
    connected: true,
    mock: false,
    spreadsheetId: '',
  }),
  appendRows: async () => ({
    provider: 'GOOGLE_SHEETS',
    spreadsheetId: '',
    sheetName: '',
    updatedRows: 0,
    mock: false,
  }),
};

function createRegistry(): ProviderFactoryRegistry {
  return {
    discovery: {
      createMock: () => mockDiscovery,
      createReal: () => realDiscovery,
      isRealConfigured: hasGooglePlacesApiKey,
    },
    search: {
      createMock: () => mockSearch,
      createReal: () => realSearch,
      isRealConfigured: hasBraveSearchApiKey,
    },
    ai: {
      createMock: () => mockAi,
      createReal: () => realAi,
      isRealConfigured: hasGeminiApiKey,
    },
    sheets: {
      createMock: () => mockSheets,
      createReal: () => realSheets,
      isRealConfigured: hasGoogleSheetsCredentials,
    },
  };
}

const fullyConfigured: ProviderEnvironment = {
  useMockProviders: false,
  geminiApiKey: 'gemini-key',
  braveSearchApiKey: 'brave-key',
  googlePlacesApiKey: 'places-key',
  googleSheetsClientEmail: 'service-account@example.com',
  googleSheetsPrivateKey: '-----BEGIN PRIVATE KEY-----',
};

describe('ProviderFactory', () => {
  it('returns mock providers for every domain when USE_MOCK_PROVIDERS is true', () => {
    const factory = createProviderFactory(createRegistry(), {
      ...fullyConfigured,
      useMockProviders: true,
    });

    expect(factory.useMockProviders).toBe(true);
    expect(factory.createDiscoveryProvider()).toBe(mockDiscovery);
    expect(factory.createSearchProvider()).toBe(mockSearch);
    expect(factory.createAiProvider()).toBe(mockAi);
    expect(factory.createSheetsProvider()).toBe(mockSheets);
  });

  it('returns real providers when mock mode is disabled and credentials exist', () => {
    const factory = createProviderFactory(createRegistry(), fullyConfigured);

    expect(factory.resolveMode('discovery')).toBe('real');
    expect(factory.createDiscoveryProvider()).toBe(realDiscovery);
    expect(factory.createSearchProvider()).toBe(realSearch);
    expect(factory.createAiProvider()).toBe(realAi);
    expect(factory.createSheetsProvider()).toBe(realSheets);
  });

  it('falls back to mock per domain when its credentials are missing', () => {
    const factory = createProviderFactory(createRegistry(), {
      ...fullyConfigured,
      braveSearchApiKey: null,
    });

    expect(factory.resolveMode('search')).toBe('mock');
    expect(factory.createSearchProvider()).toBe(mockSearch);
    expect(factory.createDiscoveryProvider()).toBe(realDiscovery);
    expect(factory.createAiProvider()).toBe(realAi);
    expect(factory.createSheetsProvider()).toBe(realSheets);
  });

  it('falls back to mock for all domains when no credentials are configured', () => {
    const factory = createProviderFactory(createRegistry(), {
      useMockProviders: false,
    });

    expect(factory.createDiscoveryProvider()).toBe(mockDiscovery);
    expect(factory.createSearchProvider()).toBe(mockSearch);
    expect(factory.createAiProvider()).toBe(mockAi);
    expect(factory.createSheetsProvider()).toBe(mockSheets);
  });

  it('throws a descriptive error when a domain is not registered', () => {
    const factory = new ProviderFactory({}, fullyConfigured);

    expect(() => factory.createDiscoveryProvider()).toThrow(
      ProviderNotRegisteredError
    );
    expect(() => factory.resolveMode('ai')).toThrow(/ai provider/i);
  });
});

describe('provider environment helpers', () => {
  it('parses USE_MOCK_PROVIDERS flags', () => {
    expect(parseUseMockProviders(undefined)).toBe(false);
    expect(parseUseMockProviders('true')).toBe(true);
    expect(parseUseMockProviders('TRUE')).toBe(true);
    expect(parseUseMockProviders('1')).toBe(true);
    expect(parseUseMockProviders('yes')).toBe(true);
    expect(parseUseMockProviders('false')).toBe(false);
    expect(parseUseMockProviders('0')).toBe(false);
  });

  it('maps process environment values into a provider environment', () => {
    const environment = providerEnvironmentFromProcessEnv({
      USE_MOCK_PROVIDERS: 'true',
      GEMINI_API_KEY: 'gemini',
      BRAVE_SEARCH_API_KEY: 'brave',
      GOOGLE_PLACES_API_KEY: 'places',
      GOOGLE_SHEETS_CLIENT_EMAIL: 'svc@example.com',
      GOOGLE_SHEETS_PRIVATE_KEY: 'key',
    });

    expect(environment).toEqual({
      useMockProviders: true,
      geminiApiKey: 'gemini',
      geminiModel: null,
      braveSearchApiKey: 'brave',
      googlePlacesApiKey: 'places',
      googleSheetsClientEmail: 'svc@example.com',
      googleSheetsPrivateKey: 'key',
      xaiApiKey: null,
      xaiModel: null,
      xaiBaseUrl: null,
      openAiCompatName: null,
      openAiCompatBaseUrl: null,
      openAiCompatApiKey: null,
      openAiCompatModel: null,
      aiProviderOrder: null,
      osmOverpassUrl: null,
    });
  });

  it('treats whitespace-only credentials as missing', () => {
    const environment: ProviderEnvironment = {
      useMockProviders: false,
      geminiApiKey: '   ',
      googleSheetsClientEmail: 'svc@example.com',
      googleSheetsPrivateKey: '',
    };

    expect(hasGeminiApiKey(environment)).toBe(false);
    expect(hasGoogleSheetsCredentials(environment)).toBe(false);
  });
});
