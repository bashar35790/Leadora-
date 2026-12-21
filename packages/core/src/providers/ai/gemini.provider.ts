import {
  AiProviderError,
  classifyAiProviderError,
  validateProviderQualificationOutput,
  type AiQualificationProvider,
  type QualificationInput,
  type QualificationProviderOutput,
} from './ai.interface.js';
import {
  GEMINI_MODEL_ENV,
  GEMINI_MODEL_PATTERN,
  GeminiClientService,
  type GeminiStructuredContentClient,
} from './gemini-client.js';
import {
  GEMINI_QUALIFICATION_RESPONSE_SCHEMA,
  GEMINI_QUALIFICATION_SYSTEM_INSTRUCTION,
  buildQualificationPrompt,
} from './qualification-prompt.js';
import type { ProviderQuota } from '../../services/provider-quota.service.js';

export const GEMINI_PROVIDER_NAME = 'gemini';

export interface GeminiProviderOptions {
  env?: NodeJS.ProcessEnv;
  client?: GeminiStructuredContentClient;
  quota?: ProviderQuota | null;
  sleep?: (ms: number) => Promise<void>;
  maxRateLimitRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function isGeminiProviderConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const key = (env.GEMINI_API_KEY ?? '').trim();
  const rawModel = (env[GEMINI_MODEL_ENV] ?? '').trim();
  const model = rawModel.startsWith('models/')
    ? rawModel.slice('models/'.length)
    : rawModel;
  return Boolean(key && model && GEMINI_MODEL_PATTERN.test(model));
}

/**
 * Gemini qualification provider using the official @google/genai SDK.
 * The model name is always resolved from `GEMINI_MODEL`; no model is hardcoded.
 */
export class GeminiProvider implements AiQualificationProvider {
  readonly name = GEMINI_PROVIDER_NAME;
  readonly providerName = GEMINI_PROVIDER_NAME;

  private readonly env: NodeJS.ProcessEnv;
  private readonly injectedClient?: GeminiStructuredContentClient;
  private readonly quota: ProviderQuota | null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRateLimitRetries: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private sharedClient?: GeminiStructuredContentClient;

  constructor(options: GeminiProviderOptions = {}) {
    this.env = options.env ?? process.env;
    this.injectedClient = options.client;
    this.quota = options.quota ?? null;
    this.sleep = options.sleep ?? defaultSleep;
    this.maxRateLimitRetries = Math.max(
      0,
      Math.trunc(options.maxRateLimitRetries ?? 2)
    );
    this.baseBackoffMs = Math.max(0, options.baseBackoffMs ?? 500);
    this.maxBackoffMs = Math.max(
      this.baseBackoffMs,
      options.maxBackoffMs ?? 4000
    );
  }

  get modelName(): string {
    if (this.injectedClient) {
      return this.injectedClient.model;
    }
    const raw = (this.env[GEMINI_MODEL_ENV] ?? '').trim();
    return raw.startsWith('models/') ? raw.slice('models/'.length) : raw;
  }

  get configured(): boolean {
    return this.injectedClient ? true : isGeminiProviderConfigured(this.env);
  }

  private getClient(): GeminiStructuredContentClient {
    if (this.injectedClient) {
      return this.injectedClient;
    }
    if (!this.sharedClient) {
      this.sharedClient = new GeminiClientService({ env: this.env });
    }
    return this.sharedClient;
  }

  async qualify(
    input: QualificationInput
  ): Promise<QualificationProviderOutput> {
    if (!this.configured) {
      throw new AiProviderError(
        'Gemini is not configured (GEMINI_API_KEY and GEMINI_MODEL are required)',
        'CONFIG',
        { providerName: GEMINI_PROVIDER_NAME }
      );
    }

    if (this.quota) {
      const quota = await this.quota.consume(GEMINI_PROVIDER_NAME, new Date());
      if (!quota.allowed) {
        throw new AiProviderError('Gemini daily quota is exhausted', 'QUOTA', {
          providerName: GEMINI_PROVIDER_NAME,
          status: 429,
        });
      }
    }

    const modelName = this.modelName;
    const client = this.getClient();
    const prompt = buildQualificationPrompt(input);
    let attempt = 0;

    for (;;) {
      try {
        const response = await client.getClient().models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction: GEMINI_QUALIFICATION_SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseSchema: GEMINI_QUALIFICATION_RESPONSE_SCHEMA,
            temperature: 0.2,
          },
        });

        const text = response.text?.trim();
        if (!text) {
          throw new AiProviderError(
            'Gemini returned an empty response for the qualification request',
            'SCHEMA_INVALID',
            { providerName: GEMINI_PROVIDER_NAME }
          );
        }

        return validateProviderQualificationOutput(
          text,
          input,
          GEMINI_PROVIDER_NAME,
          modelName,
          {
            provider: GEMINI_PROVIDER_NAME,
            model: modelName,
            response: text,
          }
        );
      } catch (error) {
        const classified = classifyAiProviderError(error, GEMINI_PROVIDER_NAME);
        if (classified.kind === 'QUOTA' && attempt < this.maxRateLimitRetries) {
          const delay = Math.min(
            this.maxBackoffMs,
            this.baseBackoffMs * 2 ** attempt
          );
          attempt += 1;
          await this.sleep(delay);
          continue;
        }
        throw classified;
      }
    }
  }
}
