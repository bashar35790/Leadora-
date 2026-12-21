import { GoogleGenAI } from '@google/genai';
import { parseUseMockProviders } from '../provider.factory.js';

export const GEMINI_MODEL_ENV = 'GEMINI_MODEL';

export const GEMINI_API_KEY_ENV = 'GEMINI_API_KEY';

/**
 * Gemini model identifiers are lowercase alphanumeric tokens with optional
 * dots, underscores, or hyphens (for example `gemini-2.5-flash`). The pattern
 * intentionally rejects paths, whitespace, and template placeholders so a
 * malformed environment value fails fast instead of reaching the API.
 */
export const GEMINI_MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export class GeminiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiConfigurationError';
  }
}

/**
 * Reads the Gemini model name from the environment on every access.
 *
 * There is deliberately no hardcoded fallback: if `GEMINI_MODEL` is missing or
 * malformed, the client refuses to initialize. A `models/` prefix is accepted
 * for convenience and stripped because the SDK expects the bare model ID.
 */
export function resolveGeminiModel(
  env: NodeJS.ProcessEnv = process.env
): string {
  const raw = (env[GEMINI_MODEL_ENV] ?? '').trim();

  if (!raw) {
    throw new GeminiConfigurationError(
      `${GEMINI_MODEL_ENV} is not configured. Set ${GEMINI_MODEL_ENV} to your Gemini model name (for example "gemini-2.5-flash") before starting the AI qualification service.`
    );
  }

  const model = raw.startsWith('models/') ? raw.slice('models/'.length) : raw;

  if (!model || !GEMINI_MODEL_PATTERN.test(model)) {
    throw new GeminiConfigurationError(
      `${GEMINI_MODEL_ENV} "${raw}" is not a valid Gemini model identifier. Expected a value such as "gemini-2.5-flash".`
    );
  }

  return model;
}

/**
 * Reads `GEMINI_API_KEY` from the environment. In live mode the key is
 * mandatory; `allowMissing` lets the mock provider environment construct the
 * wrapper without one while still failing cleanly if a live client is used.
 */
export function resolveGeminiApiKey(
  env: NodeJS.ProcessEnv = process.env,
  options: { allowMissing?: boolean } = {}
): string | null {
  const apiKey = (env[GEMINI_API_KEY_ENV] ?? '').trim();

  if (!apiKey) {
    if (options.allowMissing) {
      return null;
    }

    throw new GeminiConfigurationError(
      `${GEMINI_API_KEY_ENV} is not configured. Set ${GEMINI_API_KEY_ENV} in the environment to call Gemini in live mode.`
    );
  }

  return apiKey;
}

export interface GeminiClientOptions {
  env?: NodeJS.ProcessEnv;
  /** Injected for tests; defaults to the official SDK constructor. */
  sdkFactory?: (apiKey: string) => GoogleGenAI;
}

/**
 * Minimal structural view of the Gemini SDK used by AI qualification
 * providers. Keeping it narrow makes the provider trivial to fake in tests
 * without touching the network.
 */
export interface GeminiStructuredContentClient {
  readonly model: string;
  getClient(): {
    models: {
      generateContent(params: {
        model: string;
        contents: string;
        config: {
          systemInstruction?: string;
          responseMimeType: string;
          responseSchema?: import('@google/genai').Schema;
          temperature?: number;
        };
      }): Promise<{ text?: string }>;
    };
  };
}

/**
 * Thin wrapper around the official `@google/genai` SDK.
 *
 * The model name is resolved from `GEMINI_MODEL` at call time, never from a
 * hardcoded constant, so deploying a different model only requires an
 * environment change. The underlying SDK client is created lazily and cached.
 */
export class GeminiClientService {
  private readonly env: NodeJS.ProcessEnv;
  private readonly sdkFactory: (apiKey: string) => GoogleGenAI;
  private sdk: GoogleGenAI | undefined;

  constructor(options: GeminiClientOptions = {}) {
    this.env = options.env ?? process.env;
    this.sdkFactory =
      options.sdkFactory ?? (apiKey => new GoogleGenAI({ apiKey }));
  }

  /** True only when both the API key and a valid model name are present. */
  get isConfigured(): boolean {
    if (!this.hasApiKey) {
      return false;
    }
    try {
      resolveGeminiModel(this.env);
      return true;
    } catch {
      return false;
    }
  }

  /** True when Gemini is unavailable and should be skipped, not treated as an error. */
  get isUnavailable(): boolean {
    return !this.isConfigured;
  }

  /** Current model ID, re-read from the environment on every access. */
  get model(): string {
    return resolveGeminiModel(this.env);
  }

  get mockMode(): boolean {
    return parseUseMockProviders(this.env.USE_MOCK_PROVIDERS);
  }

  get hasApiKey(): boolean {
    return Boolean((this.env[GEMINI_API_KEY_ENV] ?? '').trim());
  }

  /**
   * Returns the shared SDK client, creating it on first use.
   *
   * Throws a `GeminiConfigurationError` when no API key is configured. In mock
   * mode this only happens if a caller incorrectly requests a live client.
   */
  getClient(): GoogleGenAI {
    const apiKey = resolveGeminiApiKey(this.env, {
      allowMissing: this.mockMode,
    });

    if (!apiKey) {
      throw new GeminiConfigurationError(
        `${GEMINI_API_KEY_ENV} is not configured. A live Gemini client cannot be created without an API key; use the mock AI provider instead.`
      );
    }

    if (!this.sdk) {
      this.sdk = this.sdkFactory(apiKey);
    }

    return this.sdk;
  }
}

/** Creates an SDK client eagerly and throws on missing configuration. */
export function createGeminiClient(
  options: GeminiClientOptions = {}
): GoogleGenAI {
  return new GeminiClientService(options).getClient();
}

let sharedClient: GeminiClientService | undefined;

/** Lazily creates the process-wide Gemini client wrapper. */
export function getSharedGeminiClient(): GeminiClientService {
  if (!sharedClient) {
    sharedClient = new GeminiClientService();
  }

  return sharedClient;
}

/** True when Gemini is usable in the supplied environment. */
export function isGeminiClientConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return new GeminiClientService({ env }).isConfigured;
}
