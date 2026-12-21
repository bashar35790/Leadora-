import {
  classifyAiProviderError,
  type AiProviderError,
  type AiProviderFailureKind,
  type AiQualificationProvider,
  type QualificationInput,
  type QualificationProviderOutput,
} from './ai.interface.js';
import { ProviderQuota } from '../../services/provider-quota.service.js';
import { createConfiguredAiProviders } from '../provider.factory.js';

export interface AiProviderAttemptFailure {
  providerName: string;
  kind: AiProviderFailureKind;
  message: string;
  status: number | null;
}

export interface AiProviderChainSuccess {
  ok: true;
  result: QualificationProviderOutput;
  providerName: string;
  modelName: string;
  attempts: AiProviderAttemptFailure[];
}

export interface AiProviderChainFailure {
  ok: false;
  reason: 'ALL_FAILED' | 'BAD_REQUEST';
  message: string;
  attempts: AiProviderAttemptFailure[];
  /** Present when the chain stopped because of a non-retryable bad-request bug. */
  bug?: AiProviderAttemptFailure;
}

export type AiProviderChainOutcome =
  AiProviderChainSuccess | AiProviderChainFailure;

export interface AiProviderChainOptions {
  /** Explicit ordered providers (tests/callers); overrides env configuration. */
  providers?: readonly AiQualificationProvider[];
  env?: NodeJS.ProcessEnv;
  quota?: ProviderQuota | null;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  logger?: Pick<Console, 'error' | 'warn'>;
  callDelayMs?: number;
  quotaBackoffBaseMs?: number;
  quotaBackoffMaxMs?: number;
}

export interface AiProviderChainConfig {
  env: NodeJS.ProcessEnv;
  orderedProviders: AiQualificationProvider[];
  callDelayMs: number;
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

function parseNonNegativeNumber(
  value: string | undefined,
  fallback: number
): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Ordered AI provider fallback chain.
 *
 * - Providers missing keys/config are skipped before any call.
 * - Cooled-down providers are skipped via ProviderQuota.
 * - Quota/429 sets a cooldown, applies bounded exponential backoff, and falls
 *   through to the next provider.
 * - 5xx, timeouts, and invalid output fall through.
 * - Bad-request 4xx stops the chain and is logged as a bug.
 * - A short delay separates outbound calls (`AI_CALL_DELAY_MS`).
 */
export class AiProviderChain {
  private readonly providers: readonly AiQualificationProvider[];
  private readonly quota: ProviderQuota | null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;
  private readonly logger: Pick<Console, 'error' | 'warn'>;
  private readonly callDelayMs: number;
  private readonly quotaBackoffBaseMs: number;
  private readonly quotaBackoffMaxMs: number;
  private readonly env: NodeJS.ProcessEnv;

  constructor(
    options: AiProviderChainOptions = {},
    orderedProviders?: readonly AiQualificationProvider[]
  ) {
    this.env = options.env ?? process.env;
    this.providers =
      orderedProviders ?? options.providers ?? this.resolveProvidersFromEnv();
    this.quota = options.quota ?? null;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger ?? console;
    this.callDelayMs = Math.max(
      0,
      options.callDelayMs ??
        parseNonNegativeNumber(this.env.AI_CALL_DELAY_MS, 1000)
    );
    this.quotaBackoffBaseMs = Math.max(
      0,
      options.quotaBackoffBaseMs ??
        parseNonNegativeNumber(this.env.AI_429_BACKOFF_MS, 250)
    );
    this.quotaBackoffMaxMs = Math.max(
      this.quotaBackoffBaseMs,
      options.quotaBackoffMaxMs ?? 4000
    );
  }

  private resolveProvidersFromEnv(): AiQualificationProvider[] {
    return createConfiguredAiProviders(this.env, { quota: this.quota });
  }

  get providerNames(): string[] {
    return this.providers.map(
      provider => provider.providerName ?? provider.name
    );
  }

  async qualify(input: QualificationInput): Promise<AiProviderChainOutcome> {
    const attempts: AiProviderAttemptFailure[] = [];
    let outboundCalls = 0;
    let quotaFailures = 0;
    let pendingBackoffMs = 0;

    for (const provider of this.providers) {
      const providerName = provider.providerName ?? provider.name;

      if (this.quota) {
        if (await this.quota.isInCooldown(providerName, this.now())) {
          attempts.push({
            providerName,
            kind: 'QUOTA',
            message: `${providerName} is in cooldown; skipped`,
            status: 429,
          });
          continue;
        }
      }

      if (outboundCalls > 0) {
        await this.sleep(Math.max(this.callDelayMs, pendingBackoffMs));
      }
      pendingBackoffMs = 0;

      try {
        outboundCalls += 1;
        const result = await provider.qualify(input);
        return {
          ok: true,
          result,
          providerName: result.providerName ?? providerName,
          modelName: result.modelName,
          attempts,
        };
      } catch (error) {
        const classified: AiProviderError = classifyAiProviderError(
          error,
          providerName
        );
        const failure: AiProviderAttemptFailure = {
          providerName,
          kind: classified.kind,
          message: classified.message,
          status: classified.status,
        };
        attempts.push(failure);

        if (classified.kind === 'BAD_REQUEST') {
          this.logger.error(
            '[AI_PROVIDER_BAD_REQUEST_BUG] AI provider rejected a qualification request; this is a bug and will not fall through',
            {
              providerName,
              status: classified.status,
              message: classified.message,
            }
          );
          return {
            ok: false,
            reason: 'BAD_REQUEST',
            message: classified.message,
            attempts,
            bug: failure,
          };
        }

        if (classified.kind === 'QUOTA') {
          quotaFailures += 1;
          pendingBackoffMs = Math.min(
            this.quotaBackoffMaxMs,
            this.quotaBackoffBaseMs * 2 ** (quotaFailures - 1)
          );
          if (this.quota) {
            await this.quota.setCooldown(
              providerName,
              this.quota.getCooldownSeconds(),
              this.now()
            );
          }
          continue;
        }

        if (classified.kind === 'CONFIG') {
          // A provider missing configuration is skipped silently, not an error.
          attempts.pop();
          continue;
        }

        // 5xx, timeout, schema-invalid, and unknown failures fall through.
      }
    }

    return {
      ok: false,
      reason: 'ALL_FAILED',
      message:
        attempts.length > 0
          ? `All configured AI providers failed: ${attempts
              .map(
                attempt =>
                  `${attempt.providerName} (${attempt.kind}): ${attempt.message}`
              )
              .join('; ')}`
          : 'No AI providers are configured',
      attempts,
    };
  }
}
