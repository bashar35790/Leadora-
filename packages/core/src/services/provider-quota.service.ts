import type { PrismaClient } from '@dokanmela/db';
import { prisma as defaultPrisma } from '@dokanmela/db';
import Redis from 'ioredis';

/** Minimal Redis surface used by ProviderQuota (easy to mock in tests). */
export interface ProviderQuotaRedis {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string | number,
    ...args: unknown[]
  ): Promise<unknown>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
  ttl?(key: string): Promise<number>;
}

export type ProviderQuotaReason = 'OK' | 'EXHAUSTED' | 'UNAVAILABLE';

export interface ProviderQuotaStatus {
  provider: string;
  day: string;
  limit: number | null;
  used: number | null;
  remaining: number | null;
  exhausted: boolean;
  available: boolean;
  reason: ProviderQuotaReason;
}

export interface ProviderQuotaConsumeResult extends ProviderQuotaStatus {
  allowed: boolean;
}

export interface ProviderQuotaOptions {
  client?: PrismaClient;
  redis?: ProviderQuotaRedis | null;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
  /** Create a lazy Redis client from REDIS_URL when none is injected. */
  autoConnectRedis?: boolean;
}

export const DEFAULT_AI_PROVIDER_COOLDOWN_SECONDS = 3600;

function hasText(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function dayStamp(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function secondsUntilDayEnd(date: Date): number {
  const end = new Date(date);
  end.setUTCHours(24, 0, 0, 0);
  return Math.max(60, Math.ceil((end.getTime() - date.getTime()) / 1000));
}

function parseNonNegativeInt(value: string | undefined): number | null {
  if (!hasText(value)) {
    return null;
  }

  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }

  return parsed;
}

/** Maps logical provider names to their environment limit variables. */
export function quotaLimitEnvName(provider: string): string {
  const normalized = provider
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');

  switch (normalized) {
    case 'GOOGLE_PLACES':
    case 'PLACES':
    case 'PLACES_VERIFY':
      return 'PLACES_DAILY_LIMIT';
    case 'BRAVE':
    case 'BRAVE_SEARCH':
      return 'BRAVE_DAILY_LIMIT';
    case 'OSM':
    case 'OSM_OVERPASS':
    case 'OVERPASS':
      return 'OSM_DAILY_LIMIT';
    case 'GEMINI':
      return 'GEMINI_DAILY_LIMIT';
    case 'GROK':
    case 'XAI':
      return 'GROK_DAILY_LIMIT';
    case 'OPENAI_COMPAT':
    case 'OPENAI_COMPATIBLE':
      return 'OPENAI_COMPAT_DAILY_LIMIT';
    default:
      return `${normalized}_DAILY_LIMIT`;
  }
}

function parseStoredCount(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.trunc(value);
  }

  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  }

  if (
    typeof value === 'object' &&
    value !== null &&
    'count' in value &&
    typeof (value as { count?: unknown }).count === 'number'
  ) {
    return Math.max(0, Math.trunc((value as { count: number }).count));
  }

  return null;
}

function parseStoredTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric;
    }

    const timestamp = Date.parse(value);
    return Number.isNaN(timestamp) ? null : timestamp;
  }

  if (
    typeof value === 'object' &&
    value !== null &&
    'until' in value &&
    typeof (value as { until?: unknown }).until === 'number'
  ) {
    return (value as { until: number }).until;
  }

  return null;
}

/**
 * Daily provider quotas and AI cooldown markers.
 *
 * Counters live in Redis under day-bucketed keys with an `AppSetting`
 * fallback when Redis is unavailable. Only operational counters/cooldowns are
 * stored here — never search results or other provider content.
 *
 * When neither Redis nor the database is reachable the quota fails closed so
 * an exhausted provider cannot be overrun.
 */
export class ProviderQuota {
  private readonly client: PrismaClient;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => Date;
  private readonly redis: ProviderQuotaRedis | null;

  constructor(options: ProviderQuotaOptions = {}) {
    this.client = options.client ?? defaultPrisma;
    this.env = options.env ?? process.env;
    this.now = options.now ?? (() => new Date());

    if (options.redis !== undefined) {
      this.redis = options.redis;
    } else if (
      options.autoConnectRedis !== false &&
      hasText(this.env.REDIS_URL)
    ) {
      const url = this.env.REDIS_URL.trim();
      try {
        const redisClient = new Redis(url, {
          lazyConnect: true,
          connectTimeout: 1500,
          maxRetriesPerRequest: 1,
          enableReadyCheck: false,
          retryStrategy: () => null,
        });
        redisClient.on('error', () => {
          // Failures fall through to the AppSetting backing store.
        });
        this.redis = redisClient as unknown as ProviderQuotaRedis;
      } catch {
        this.redis = null;
      }
    } else {
      this.redis = null;
    }
  }

  /** Current UTC day bucket (YYYY-MM-DD). */
  getDay(date: Date = this.now()): string {
    return dayStamp(date);
  }

  dailyKey(provider: string, date: Date = this.now()): string {
    return `quota:${provider}:${dayStamp(date)}`;
  }

  cooldownKey(provider: string): string {
    return `cooldown:${provider}`;
  }

  appSettingKey(provider: string, date: Date = this.now()): string {
    return `providerQuota:${provider}:${dayStamp(date)}`;
  }

  cooldownSettingKey(provider: string): string {
    return `providerCooldown:${provider}`;
  }

  getLimit(provider: string): number | null {
    const envName = quotaLimitEnvName(provider);
    const direct = parseNonNegativeInt(this.env[envName]);

    if (direct !== null) {
      return direct;
    }

    const upper = provider
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_');
    const alternate = parseNonNegativeInt(this.env[`${upper}_DAILY_LIMIT`]);
    return alternate;
  }

  getCooldownSeconds(): number {
    const parsed = parseNonNegativeInt(this.env.AI_PROVIDER_COOLDOWN_SECONDS);
    return parsed !== null && parsed > 0
      ? parsed
      : DEFAULT_AI_PROVIDER_COOLDOWN_SECONDS;
  }

  private async redisGet(key: string): Promise<string | null> {
    if (!this.redis) {
      return null;
    }

    try {
      return await this.redis.get(key);
    } catch {
      return null;
    }
  }

  private async redisSet(
    key: string,
    value: string,
    ttlSeconds: number
  ): Promise<boolean> {
    if (!this.redis) {
      return false;
    }

    try {
      await this.redis.set(
        key,
        value,
        'EX',
        Math.max(1, Math.ceil(ttlSeconds))
      );
      return true;
    } catch {
      return false;
    }
  }

  private async readAppSettingResult(
    key: string
  ): Promise<{ ok: boolean; value: unknown | null }> {
    try {
      const appSetting = (
        this.client as unknown as {
          appSetting?: {
            findUnique?: (args: {
              where: { key: string };
              select?: { value: true };
            }) => Promise<{ value: unknown } | null>;
          };
        }
      ).appSetting;
      if (!appSetting?.findUnique) {
        return { ok: false, value: null };
      }

      const record = await appSetting.findUnique({
        where: { key },
        select: { value: true },
      });
      return { ok: true, value: record?.value ?? null };
    } catch {
      return { ok: false, value: null };
    }
  }

  private async readAppSetting(key: string): Promise<unknown | null> {
    return (await this.readAppSettingResult(key)).value;
  }

  private async writeAppSetting(key: string, value: unknown): Promise<boolean> {
    try {
      const appSetting = (
        this.client as unknown as {
          appSetting?: {
            upsert?: (args: {
              where: { key: string };
              update: { value: unknown };
              create: { key: string; value: unknown };
            }) => Promise<unknown>;
          };
        }
      ).appSetting;
      if (!appSetting?.upsert) {
        return false;
      }

      await appSetting.upsert({
        where: { key },
        update: { value },
        create: { key, value },
      });
      return true;
    } catch {
      return false;
    }
  }

  private async redisGetResult(
    key: string
  ): Promise<{ ok: boolean; value: string | null }> {
    if (!this.redis) {
      return { ok: false, value: null };
    }

    try {
      return { ok: true, value: await this.redis.get(key) };
    } catch {
      return { ok: false, value: null };
    }
  }

  async getUsage(
    provider: string,
    date: Date = this.now()
  ): Promise<number | null> {
    const key = this.dailyKey(provider, date);
    const fromRedis = await this.redisGetResult(key);

    if (fromRedis.ok) {
      // A reachable Redis store with no key yet means zero usage today.
      return parseStoredCount(fromRedis.value) ?? 0;
    }

    const fromSetting = await this.readAppSettingResult(
      this.appSettingKey(provider, date)
    );
    if (!fromSetting.ok) {
      return null;
    }

    return parseStoredCount(fromSetting.value) ?? 0;
  }

  async check(
    provider: string,
    date: Date = this.now()
  ): Promise<ProviderQuotaStatus> {
    const limit = this.getLimit(provider);
    const day = dayStamp(date);
    const used = await this.getUsage(provider, date);

    if (used === null) {
      return {
        provider,
        day,
        limit,
        used: null,
        remaining: null,
        exhausted: true,
        available: false,
        reason: 'UNAVAILABLE',
      };
    }

    if (limit === null) {
      return {
        provider,
        day,
        limit,
        used,
        remaining: null,
        exhausted: false,
        available: true,
        reason: 'OK',
      };
    }

    const remaining = Math.max(limit - used, 0);
    const exhausted = used >= limit;

    return {
      provider,
      day,
      limit,
      used,
      remaining,
      exhausted,
      available: true,
      reason: exhausted ? 'EXHAUSTED' : 'OK',
    };
  }

  async isExhausted(
    provider: string,
    date: Date = this.now()
  ): Promise<boolean> {
    return (await this.check(provider, date)).exhausted;
  }

  async isAvailable(
    provider: string,
    date: Date = this.now()
  ): Promise<boolean> {
    return (await this.check(provider, date)).available;
  }

  /**
   * Increments a counter by `amount` (default 1). Returns the new usage or
   * `null` when neither Redis nor AppSetting can persist the increment.
   */
  async increment(
    provider: string,
    amount = 1,
    date: Date = this.now()
  ): Promise<number | null> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Quota increment amount must be a positive number');
    }

    const incrementBy = Math.trunc(amount);
    const key = this.dailyKey(provider, date);

    if (this.redis) {
      try {
        let next = 0;
        for (let i = 0; i < incrementBy; i += 1) {
          next = await this.redis.incr(key);
        }
        if (next === incrementBy) {
          await this.redis.expire(key, secondsUntilDayEnd(date));
        }
        return next;
      } catch {
        // Fall through to AppSetting.
      }
    }

    const settingKey = this.appSettingKey(provider, date);
    const current =
      parseStoredCount(await this.readAppSetting(settingKey)) ?? 0;
    const next = current + incrementBy;
    const persisted = await this.writeAppSetting(settingKey, {
      count: next,
      day: dayStamp(date),
    });

    return persisted ? next : null;
  }

  /** Checks the daily limit and atomically consumes one unit when allowed. */
  async consume(
    provider: string,
    date: Date = this.now()
  ): Promise<ProviderQuotaConsumeResult> {
    const status = await this.check(provider, date);

    if (!status.available) {
      return { ...status, allowed: false };
    }

    if (status.limit === null) {
      return { ...status, allowed: true };
    }

    if (status.exhausted) {
      return { ...status, allowed: false };
    }

    const next = await this.increment(provider, 1, date);

    if (next === null) {
      return {
        ...status,
        allowed: false,
        exhausted: true,
        available: false,
        reason: 'UNAVAILABLE',
      };
    }

    const used = next;
    const exhausted = used >= status.limit;
    return {
      ...status,
      used,
      remaining: Math.max(status.limit - used, 0),
      exhausted,
      allowed: used <= status.limit,
      reason: used <= status.limit ? 'OK' : 'EXHAUSTED',
    };
  }

  /** True when the provider has no remaining daily calls (or quota unavailable). */
  async shouldSkip(
    provider: string,
    date: Date = this.now()
  ): Promise<boolean> {
    return (await this.check(provider, date)).exhausted;
  }

  async setCooldown(
    provider: string,
    seconds: number = this.getCooldownSeconds(),
    now: Date = this.now()
  ): Promise<boolean> {
    const ttl = Math.max(1, Math.ceil(seconds));
    const until = now.getTime() + ttl * 1000;
    const key = this.cooldownKey(provider);
    const redisStored = await this.redisSet(key, String(until), ttl);
    if (redisStored) {
      return true;
    }

    return this.writeAppSetting(this.cooldownSettingKey(provider), {
      until,
    });
  }

  async getCooldownUntil(
    provider: string,
    now: Date = this.now()
  ): Promise<Date | null> {
    const key = this.cooldownKey(provider);
    const fromRedis = await this.redisGet(key);
    let until = parseStoredTimestamp(fromRedis);

    if (until === null) {
      const fromSetting = await this.readAppSettingResult(
        this.cooldownSettingKey(provider)
      );
      until = parseStoredTimestamp(fromSetting.value);
    }

    if (until === null || until <= now.getTime()) {
      return null;
    }

    return new Date(until);
  }

  async isInCooldown(
    provider: string,
    now: Date = this.now()
  ): Promise<boolean> {
    return (await this.getCooldownUntil(provider, now)) !== null;
  }

  async clearCooldown(provider: string): Promise<void> {
    const key = this.cooldownKey(provider);

    if (this.redis) {
      try {
        await this.redis.del(key);
      } catch {
        // Fall through to AppSetting cleanup.
      }
    }

    await this.writeAppSetting(this.cooldownSettingKey(provider), null);
  }
}
