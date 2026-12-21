import type { AiQualificationProvider } from './ai/ai.interface.js';
import {
  GeminiProvider,
  isGeminiProviderConfigured,
} from './ai/gemini.provider.js';
import { GrokProvider } from './ai/grok.provider.js';
import {
  OpenAiCompatibleProvider,
  isOpenAiCompatibleProviderConfigured,
} from './ai/openai-compatible.provider.js';
import { MockAiQualificationProvider } from './ai/mock-ai.provider.js';
import type { DiscoveryProvider } from './discovery/discovery.interface.js';
import { OsmOverpassProvider } from './discovery/osm-overpass.provider.js';
import { GooglePlacesProvider } from './discovery/google-places.provider.js';
import { MockDiscoveryProvider } from './discovery/mock-discovery.provider.js';
import type { WebSearchProvider } from './search/search.interface.js';
import { BraveSearchProvider } from './search/brave-search.provider.js';
import type { SheetsProvider } from './sheets/sheets.interface.js';
import type { ProviderQuota } from '../services/provider-quota.service.js';

export type ProviderDomain = 'discovery' | 'search' | 'ai' | 'sheets';

export type ProviderMode = 'mock' | 'real';

export interface ProviderEnvironment {
  useMockProviders: boolean;
  geminiApiKey?: string | null;
  geminiModel?: string | null;
  braveSearchApiKey?: string | null;
  googlePlacesApiKey?: string | null;
  googleSheetsClientEmail?: string | null;
  googleSheetsPrivateKey?: string | null;
  xaiApiKey?: string | null;
  xaiModel?: string | null;
  xaiBaseUrl?: string | null;
  openAiCompatName?: string | null;
  openAiCompatBaseUrl?: string | null;
  openAiCompatApiKey?: string | null;
  openAiCompatModel?: string | null;
  aiProviderOrder?: string | null;
  osmOverpassUrl?: string | null;
}

export interface ProviderRegistration<TProvider> {
  createMock: () => TProvider;
  createReal: () => TProvider;
  isRealConfigured: (environment: ProviderEnvironment) => boolean;
}

export interface ProviderFactoryRegistry {
  discovery?: ProviderRegistration<DiscoveryProvider>;
  search?: ProviderRegistration<WebSearchProvider>;
  ai?: ProviderRegistration<AiQualificationProvider>;
  sheets?: ProviderRegistration<SheetsProvider>;
}

export interface ConfiguredProviderOptions {
  quota?: ProviderQuota | null;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

const TRUTHY_FLAGS = new Set(['true', '1', 'yes', 'on']);

function hasText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export function hasGeminiApiKey(environment: ProviderEnvironment): boolean {
  return hasText(environment.geminiApiKey);
}

export function hasGeminiConfig(environment: ProviderEnvironment): boolean {
  return Boolean(
    hasText(environment.geminiApiKey) &&
    hasText(environment.geminiModel) &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(
      (environment.geminiModel ?? '').trim().replace(/^models\//, '')
    )
  );
}

export function hasBraveSearchApiKey(
  environment: ProviderEnvironment
): boolean {
  return hasText(environment.braveSearchApiKey);
}

export function hasGooglePlacesApiKey(
  environment: ProviderEnvironment
): boolean {
  return hasText(environment.googlePlacesApiKey);
}

export function hasGrokConfig(environment: ProviderEnvironment): boolean {
  return Boolean(
    hasText(environment.xaiApiKey) &&
    hasText(environment.xaiModel) &&
    hasText(environment.xaiBaseUrl)
  );
}

export function hasOpenAiCompatConfig(
  environment: ProviderEnvironment
): boolean {
  return Boolean(
    hasText(environment.openAiCompatName) &&
    hasText(environment.openAiCompatBaseUrl) &&
    hasText(environment.openAiCompatApiKey) &&
    hasText(environment.openAiCompatModel)
  );
}

export function hasGoogleSheetsCredentials(
  environment: ProviderEnvironment
): boolean {
  return (
    hasText(environment.googleSheetsClientEmail) &&
    hasText(environment.googleSheetsPrivateKey)
  );
}

export function parseUseMockProviders(value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  return TRUTHY_FLAGS.has(value.trim().toLowerCase());
}

export function parseAiProviderOrder(value: string | undefined): string[] {
  const raw = (value ?? '').trim();
  if (!raw) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of raw.split(',')) {
    const normalized = entry.trim().toLowerCase().replace(/\s+/g, '_');
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export function providerEnvironmentFromProcessEnv(
  env: NodeJS.ProcessEnv = process.env
): ProviderEnvironment {
  return {
    useMockProviders: parseUseMockProviders(env.USE_MOCK_PROVIDERS),
    geminiApiKey: env.GEMINI_API_KEY ?? null,
    geminiModel: env.GEMINI_MODEL ?? null,
    braveSearchApiKey: env.BRAVE_SEARCH_API_KEY ?? null,
    googlePlacesApiKey: env.GOOGLE_PLACES_API_KEY ?? null,
    googleSheetsClientEmail: env.GOOGLE_SHEETS_CLIENT_EMAIL ?? null,
    googleSheetsPrivateKey: env.GOOGLE_SHEETS_PRIVATE_KEY ?? null,
    xaiApiKey: env.XAI_API_KEY ?? null,
    xaiModel: env.XAI_MODEL ?? null,
    xaiBaseUrl: env.XAI_BASE_URL ?? null,
    openAiCompatName: env.OPENAI_COMPAT_NAME ?? null,
    openAiCompatBaseUrl: env.OPENAI_COMPAT_BASE_URL ?? null,
    openAiCompatApiKey: env.OPENAI_COMPAT_API_KEY ?? null,
    openAiCompatModel: env.OPENAI_COMPAT_MODEL ?? null,
    aiProviderOrder: env.AI_PROVIDER_ORDER ?? null,
    osmOverpassUrl: env.OSM_OVERPASS_URL ?? null,
  };
}

function environmentFromProcessEnv(
  env: NodeJS.ProcessEnv
): ProviderEnvironment {
  return providerEnvironmentFromProcessEnv(env);
}

/**
 * Builds the ordered AI provider list from `AI_PROVIDER_ORDER`, skipping
 * providers whose key/model/base URL config is missing. When
 * `USE_MOCK_PROVIDERS=true`, only the deterministic mock provider is returned.
 */
export function createConfiguredAiProviders(
  env: NodeJS.ProcessEnv = process.env,
  options: ConfiguredProviderOptions = {}
): AiQualificationProvider[] {
  if (parseUseMockProviders(env.USE_MOCK_PROVIDERS)) {
    return [new MockAiQualificationProvider()];
  }

  const environment = environmentFromProcessEnv(env);
  const order = parseAiProviderOrder(env.AI_PROVIDER_ORDER ?? 'gemini,grok');
  const providers: AiQualificationProvider[] = [];
  const compatName = (env.OPENAI_COMPAT_NAME ?? '').trim().toLowerCase();

  for (const name of order) {
    switch (name) {
      case 'gemini': {
        if (isGeminiProviderConfigured(env)) {
          providers.push(
            new GeminiProvider({
              env,
              quota: options.quota,
              ...(options.sleep ? { sleep: options.sleep } : {}),
            })
          );
        }
        break;
      }
      case 'grok':
      case 'xai': {
        if (hasGrokConfig(environment)) {
          providers.push(
            new GrokProvider({
              env,
              quota: options.quota,
              ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
              ...(options.sleep ? { sleep: options.sleep } : {}),
              ...(options.timeoutMs !== undefined
                ? { timeoutMs: options.timeoutMs }
                : {}),
            })
          );
        }
        break;
      }
      case 'openai_compat':
      case 'openai_compatible':
      case 'compat': {
        if (isOpenAiCompatibleProviderConfigured(env)) {
          providers.push(
            new OpenAiCompatibleProvider({
              env,
              quota: options.quota,
              ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
              ...(options.sleep ? { sleep: options.sleep } : {}),
              ...(options.timeoutMs !== undefined
                ? { timeoutMs: options.timeoutMs }
                : {}),
            })
          );
        }
        break;
      }
      case 'mock': {
        providers.push(new MockAiQualificationProvider());
        break;
      }
      default: {
        if (
          compatName &&
          name === compatName &&
          isOpenAiCompatibleProviderConfigured(env)
        ) {
          providers.push(
            new OpenAiCompatibleProvider({
              env,
              quota: options.quota,
              ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
              ...(options.sleep ? { sleep: options.sleep } : {}),
            })
          );
        }
        break;
      }
    }
  }

  return providers;
}

/**
 * Builds the discovery source providers. Google Places is intentionally not a
 * discovery source: it runs only in verify mode via `createConfiguredPlacesVerifier`.
 */
export function createConfiguredDiscoveryProviders(
  env: NodeJS.ProcessEnv = process.env,
  options: ConfiguredProviderOptions = {}
): DiscoveryProvider[] {
  if (parseUseMockProviders(env.USE_MOCK_PROVIDERS)) {
    return [new MockDiscoveryProvider()];
  }

  return [
    new OsmOverpassProvider({
      env,
      quota: options.quota,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.sleep ? { sleep: options.sleep } : {}),
      ...(options.timeoutMs !== undefined
        ? { timeoutMs: options.timeoutMs }
        : {}),
    }),
  ];
}

/** Creates the Google Places verify-mode provider, or null when unconfigured. */
export function createConfiguredPlacesVerifier(
  env: NodeJS.ProcessEnv = process.env,
  options: ConfiguredProviderOptions = {}
): GooglePlacesProvider | null {
  if (parseUseMockProviders(env.USE_MOCK_PROVIDERS)) {
    return null;
  }

  const apiKey = (env.GOOGLE_PLACES_API_KEY ?? '').trim();
  if (!apiKey) {
    return null;
  }

  return new GooglePlacesProvider({
    apiKey,
    quota: options.quota,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
}

export class ProviderNotRegisteredError extends Error {
  constructor(domain: ProviderDomain) {
    super(`No ${domain} provider is registered with the provider factory`);
    this.name = 'ProviderNotRegisteredError';
  }
}

export class ProviderFactory {
  constructor(
    private readonly registry: ProviderFactoryRegistry = {},
    private readonly environment: ProviderEnvironment = providerEnvironmentFromProcessEnv()
  ) {}

  get env(): ProviderEnvironment {
    return this.environment;
  }

  get useMockProviders(): boolean {
    return this.environment.useMockProviders;
  }

  resolveMode(domain: ProviderDomain): ProviderMode {
    switch (domain) {
      case 'discovery':
        return this.modeFor(this.registry.discovery, domain);
      case 'search':
        return this.modeFor(this.registry.search, domain);
      case 'ai':
        return this.modeFor(this.registry.ai, domain);
      case 'sheets':
        return this.modeFor(this.registry.sheets, domain);
    }
  }

  createDiscoveryProvider(): DiscoveryProvider {
    return this.create('discovery', this.registry.discovery);
  }

  createSearchProvider(): WebSearchProvider {
    return this.create('search', this.registry.search);
  }

  createAiProvider(): AiQualificationProvider {
    return this.create('ai', this.registry.ai);
  }

  createSheetsProvider(): SheetsProvider {
    return this.create('sheets', this.registry.sheets);
  }

  private modeFor<TProvider>(
    registration: ProviderRegistration<TProvider> | undefined,
    domain: ProviderDomain
  ): ProviderMode {
    if (!registration) {
      throw new ProviderNotRegisteredError(domain);
    }

    if (this.environment.useMockProviders) {
      return 'mock';
    }

    return registration.isRealConfigured(this.environment) ? 'real' : 'mock';
  }

  private create<TProvider>(
    domain: ProviderDomain,
    registration: ProviderRegistration<TProvider> | undefined
  ): TProvider {
    if (!registration) {
      throw new ProviderNotRegisteredError(domain);
    }

    return this.modeFor(registration, domain) === 'mock'
      ? registration.createMock()
      : registration.createReal();
  }
}

export function createProviderFactory(
  registry: ProviderFactoryRegistry,
  environment: ProviderEnvironment = providerEnvironmentFromProcessEnv()
): ProviderFactory {
  return new ProviderFactory(registry, environment);
}

export const defaultProviderRegistry: ProviderFactoryRegistry = {};

export function createDefaultProviderFactory(
  environment: ProviderEnvironment = providerEnvironmentFromProcessEnv()
): ProviderFactory {
  const processEnv = {
    USE_MOCK_PROVIDERS: environment.useMockProviders ? 'true' : 'false',
    GEMINI_API_KEY: environment.geminiApiKey ?? '',
    GEMINI_MODEL: environment.geminiModel ?? '',
    BRAVE_SEARCH_API_KEY: environment.braveSearchApiKey ?? '',
    GOOGLE_PLACES_API_KEY: environment.googlePlacesApiKey ?? '',
    GOOGLE_SHEETS_CLIENT_EMAIL: environment.googleSheetsClientEmail ?? '',
    GOOGLE_SHEETS_PRIVATE_KEY: environment.googleSheetsPrivateKey ?? '',
    XAI_API_KEY: environment.xaiApiKey ?? '',
    XAI_MODEL: environment.xaiModel ?? '',
    XAI_BASE_URL: environment.xaiBaseUrl ?? '',
    OPENAI_COMPAT_NAME: environment.openAiCompatName ?? '',
    OPENAI_COMPAT_BASE_URL: environment.openAiCompatBaseUrl ?? '',
    OPENAI_COMPAT_API_KEY: environment.openAiCompatApiKey ?? '',
    OPENAI_COMPAT_MODEL: environment.openAiCompatModel ?? '',
    AI_PROVIDER_ORDER: environment.aiProviderOrder ?? '',
    OSM_OVERPASS_URL: environment.osmOverpassUrl ?? '',
  } satisfies NodeJS.ProcessEnv;

  const configuredProviders = createConfiguredAiProviders(processEnv);

  const registry: ProviderFactoryRegistry = {
    discovery: {
      createMock: () => new MockDiscoveryProvider(),
      createReal: () => new OsmOverpassProvider({ env: processEnv }),
      isRealConfigured: () => true,
    },
    search: {
      createMock: () =>
        new BraveSearchProvider({
          apiKey: 'mock-brave-key',
          fetchImpl: async () =>
            new Response('{"web":{"results":[]}}', {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
        }),
      createReal: () =>
        new BraveSearchProvider({
          apiKey: processEnv.BRAVE_SEARCH_API_KEY ?? '',
        }),
      isRealConfigured: hasBraveSearchApiKey,
    },
    ai: {
      createMock: () => new MockAiQualificationProvider(),
      createReal: () =>
        configuredProviders[0] ?? new MockAiQualificationProvider(),
      isRealConfigured: () => configuredProviders.length > 0,
    },
    sheets: {
      createMock: () => ({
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
      }),
      createReal: () => {
        throw new Error('Google Sheets provider must be registered explicitly');
      },
      isRealConfigured: hasGoogleSheetsCredentials,
    },
  };

  return new ProviderFactory(registry, environment);
}
