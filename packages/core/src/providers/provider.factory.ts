import type { AiQualificationProvider } from './ai/ai.interface.js';
import type { DiscoveryProvider } from './discovery/discovery.interface.js';
import type { WebSearchProvider } from './search/search.interface.js';
import type { SheetsProvider } from './sheets/sheets.interface.js';

export type ProviderDomain = 'discovery' | 'search' | 'ai' | 'sheets';

export type ProviderMode = 'mock' | 'real';

export interface ProviderEnvironment {
  useMockProviders: boolean;
  geminiApiKey?: string | null;
  braveSearchApiKey?: string | null;
  googlePlacesApiKey?: string | null;
  googleSheetsClientEmail?: string | null;
  googleSheetsPrivateKey?: string | null;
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

const TRUTHY_FLAGS = new Set(['true', '1', 'yes', 'on']);

function hasText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

export function hasGeminiApiKey(environment: ProviderEnvironment): boolean {
  return hasText(environment.geminiApiKey);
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

export function providerEnvironmentFromProcessEnv(
  env: NodeJS.ProcessEnv = process.env
): ProviderEnvironment {
  return {
    useMockProviders: parseUseMockProviders(env.USE_MOCK_PROVIDERS),
    geminiApiKey: env.GEMINI_API_KEY ?? null,
    braveSearchApiKey: env.BRAVE_SEARCH_API_KEY ?? null,
    googlePlacesApiKey: env.GOOGLE_PLACES_API_KEY ?? null,
    googleSheetsClientEmail: env.GOOGLE_SHEETS_CLIENT_EMAIL ?? null,
    googleSheetsPrivateKey: env.GOOGLE_SHEETS_PRIVATE_KEY ?? null,
  };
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
  return new ProviderFactory(defaultProviderRegistry, environment);
}
