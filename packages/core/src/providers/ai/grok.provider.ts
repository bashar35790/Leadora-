import {
  AiProviderError,
  validateProviderQualificationOutput,
  type AiQualificationProvider,
  type QualificationInput,
  type QualificationProviderOutput,
} from './ai.interface.js';
import { callOpenAiCompatibleChat } from './openai-chat-client.js';
import {
  GEMINI_QUALIFICATION_SYSTEM_INSTRUCTION,
  buildQualificationPrompt,
} from './qualification-prompt.js';
import type { ProviderQuota } from '../../services/provider-quota.service.js';

export const GROK_PROVIDER_NAME = 'grok';

export interface GrokProviderOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  quota?: ProviderQuota | null;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  maxRateLimitRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

export function isGrokProviderConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return Boolean(
    (env.XAI_API_KEY ?? '').trim() &&
    (env.XAI_BASE_URL ?? '').trim() &&
    (env.XAI_MODEL ?? '').trim()
  );
}

/** xAI Grok provider configured exclusively from env. */
export class GrokProvider implements AiQualificationProvider {
  readonly name = GROK_PROVIDER_NAME;
  readonly providerName = GROK_PROVIDER_NAME;

  private readonly env: NodeJS.ProcessEnv;
  private readonly fetchImpl?: typeof fetch;
  private readonly quota: ProviderQuota | null;
  private readonly sleep?: (ms: number) => Promise<void>;
  private readonly timeoutMs?: number;
  private readonly maxRateLimitRetries?: number;
  private readonly baseBackoffMs?: number;
  private readonly maxBackoffMs?: number;

  constructor(options: GrokProviderOptions = {}) {
    this.env = options.env ?? process.env;
    this.fetchImpl = options.fetchImpl;
    this.quota = options.quota ?? null;
    this.sleep = options.sleep;
    this.timeoutMs = options.timeoutMs;
    this.maxRateLimitRetries = options.maxRateLimitRetries;
    this.baseBackoffMs = options.baseBackoffMs;
    this.maxBackoffMs = options.maxBackoffMs;
  }

  get modelName(): string {
    return (this.env.XAI_MODEL ?? '').trim();
  }

  get configured(): boolean {
    return isGrokProviderConfigured(this.env);
  }

  async qualify(
    input: QualificationInput
  ): Promise<QualificationProviderOutput> {
    if (!this.configured) {
      throw new AiProviderError(
        'Grok is not configured (XAI_API_KEY, XAI_BASE_URL, and XAI_MODEL are required)',
        'CONFIG',
        { providerName: GROK_PROVIDER_NAME }
      );
    }

    if (this.quota) {
      const quota = await this.quota.consume(GROK_PROVIDER_NAME, new Date());
      if (!quota.allowed) {
        throw new AiProviderError('Grok daily quota is exhausted', 'QUOTA', {
          providerName: GROK_PROVIDER_NAME,
          status: 429,
        });
      }
    }

    const modelName = this.modelName;
    const { content, raw } = await callOpenAiCompatibleChat({
      providerName: GROK_PROVIDER_NAME,
      baseUrl: (this.env.XAI_BASE_URL ?? '').trim(),
      apiKey: (this.env.XAI_API_KEY ?? '').trim(),
      model: modelName,
      systemPrompt: GEMINI_QUALIFICATION_SYSTEM_INSTRUCTION,
      userPrompt: buildQualificationPrompt(input),
      fetchImpl: this.fetchImpl,
      ...(this.sleep ? { sleep: this.sleep } : {}),
      ...(this.timeoutMs !== undefined ? { timeoutMs: this.timeoutMs } : {}),
      ...(this.maxRateLimitRetries !== undefined
        ? { maxRateLimitRetries: this.maxRateLimitRetries }
        : {}),
      ...(this.baseBackoffMs !== undefined
        ? { baseBackoffMs: this.baseBackoffMs }
        : {}),
      ...(this.maxBackoffMs !== undefined
        ? { maxBackoffMs: this.maxBackoffMs }
        : {}),
    });

    return validateProviderQualificationOutput(
      content,
      input,
      GROK_PROVIDER_NAME,
      modelName,
      { provider: GROK_PROVIDER_NAME, model: modelName, response: raw }
    );
  }
}
