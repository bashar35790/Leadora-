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

export const DEFAULT_OPENAI_COMPAT_NAME = 'openai_compat';

export interface OpenAiCompatibleProviderOptions {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  quota?: ProviderQuota | null;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
  maxRateLimitRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

export function isOpenAiCompatibleProviderConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return Boolean(
    (env.OPENAI_COMPAT_NAME ?? '').trim() &&
    (env.OPENAI_COMPAT_BASE_URL ?? '').trim() &&
    (env.OPENAI_COMPAT_API_KEY ?? '').trim() &&
    (env.OPENAI_COMPAT_MODEL ?? '').trim()
  );
}

/** Generic OpenAI-compatible provider configured entirely through env. */
export class OpenAiCompatibleProvider implements AiQualificationProvider {
  private readonly env: NodeJS.ProcessEnv;
  private readonly fetchImpl?: typeof fetch;
  private readonly quota: ProviderQuota | null;
  private readonly sleep?: (ms: number) => Promise<void>;
  private readonly timeoutMs?: number;
  private readonly maxRateLimitRetries?: number;
  private readonly baseBackoffMs?: number;
  private readonly maxBackoffMs?: number;

  constructor(options: OpenAiCompatibleProviderOptions = {}) {
    this.env = options.env ?? process.env;
    this.fetchImpl = options.fetchImpl;
    this.quota = options.quota ?? null;
    this.sleep = options.sleep;
    this.timeoutMs = options.timeoutMs;
    this.maxRateLimitRetries = options.maxRateLimitRetries;
    this.baseBackoffMs = options.baseBackoffMs;
    this.maxBackoffMs = options.maxBackoffMs;
  }

  get name(): string {
    return (
      (this.env.OPENAI_COMPAT_NAME ?? '').trim() || DEFAULT_OPENAI_COMPAT_NAME
    );
  }

  get providerName(): string {
    return this.name;
  }

  get modelName(): string {
    return (this.env.OPENAI_COMPAT_MODEL ?? '').trim();
  }

  get configured(): boolean {
    return isOpenAiCompatibleProviderConfigured(this.env);
  }

  async qualify(
    input: QualificationInput
  ): Promise<QualificationProviderOutput> {
    if (!this.configured) {
      throw new AiProviderError(
        'OpenAI-compatible provider is not configured (OPENAI_COMPAT_NAME, OPENAI_COMPAT_BASE_URL, OPENAI_COMPAT_API_KEY, and OPENAI_COMPAT_MODEL are required)',
        'CONFIG',
        { providerName: this.name }
      );
    }

    const providerName = this.name;
    if (this.quota) {
      const quota = await this.quota.consume(providerName, new Date());
      if (!quota.allowed) {
        throw new AiProviderError(
          `${providerName} daily quota is exhausted`,
          'QUOTA',
          { providerName, status: 429 }
        );
      }
    }

    const modelName = this.modelName;
    const { content, raw } = await callOpenAiCompatibleChat({
      providerName,
      baseUrl: (this.env.OPENAI_COMPAT_BASE_URL ?? '').trim(),
      apiKey: (this.env.OPENAI_COMPAT_API_KEY ?? '').trim(),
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
      providerName,
      modelName,
      { provider: providerName, model: modelName, response: raw }
    );
  }
}
