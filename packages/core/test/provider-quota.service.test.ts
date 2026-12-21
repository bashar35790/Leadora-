import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@dokanmela/db';
import {
  DEFAULT_AI_PROVIDER_COOLDOWN_SECONDS,
  ProviderQuota,
  quotaLimitEnvName,
  type ProviderQuotaRedis,
} from '../src/services/provider-quota.service.js';

const NOW = new Date('2026-12-21T10:00:00.000Z');

function createFakeRedis(): ProviderQuotaRedis & {
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  return {
    store,
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(key, value) {
      store.set(key, String(value));
      return 'OK';
    },
    async incr(key) {
      const next = Number.parseInt(store.get(key) ?? '0', 10) + 1;
      store.set(key, String(next));
      return next;
    },
    async expire() {
      return 1;
    },
    async del(key) {
      store.delete(key);
      return 1;
    },
  };
}

function createFakeAppSettingClient() {
  const store = new Map<string, unknown>();
  const client = {
    appSetting: {
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
        store.has(where.key) ? { value: store.get(where.key) } : null
      ),
      upsert: vi.fn(
        async ({
          where,
          update,
          create,
        }: {
          where: { key: string };
          update: { value: unknown };
          create: { value: unknown };
        }) => {
          store.set(
            where.key,
            store.has(where.key) ? update.value : create.value
          );
          return { key: where.key, value: store.get(where.key) };
        }
      ),
    },
  } as unknown as PrismaClient & {
    appSetting: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
    };
  };

  return { client, store };
}

describe('ProviderQuota limit configuration', () => {
  it('maps provider names to their env limit variables', () => {
    expect(quotaLimitEnvName('GOOGLE_PLACES')).toBe('PLACES_DAILY_LIMIT');
    expect(quotaLimitEnvName('BRAVE_SEARCH')).toBe('BRAVE_DAILY_LIMIT');
    expect(quotaLimitEnvName('OSM')).toBe('OSM_DAILY_LIMIT');
    expect(quotaLimitEnvName('gemini')).toBe('GEMINI_DAILY_LIMIT');
    expect(quotaLimitEnvName('grok')).toBe('GROK_DAILY_LIMIT');
  });

  it('reads limits from env without hardcoding provider defaults', () => {
    const env = {
      PLACES_DAILY_LIMIT: '25',
      BRAVE_DAILY_LIMIT: '40',
      OSM_DAILY_LIMIT: '12',
      GEMINI_DAILY_LIMIT: '0',
    };
    const quota = new ProviderQuota({
      client: {} as PrismaClient,
      redis: null,
      env,
    });

    expect(quota.getLimit('GOOGLE_PLACES')).toBe(25);
    expect(quota.getLimit('BRAVE_SEARCH')).toBe(40);
    expect(quota.getLimit('OSM')).toBe(12);
    expect(quota.getLimit('gemini')).toBe(0);
    expect(quota.getLimit('grok')).toBeNull();
    expect(quota.getLimit('mock')).toBeNull();
  });
});

describe('ProviderQuota daily counters', () => {
  it('consumes from Redis and stops at the daily limit', async () => {
    const redis = createFakeRedis();
    const quota = new ProviderQuota({
      client: {} as PrismaClient,
      redis,
      env: { OSM_DAILY_LIMIT: '1' },
    });

    const first = await quota.consume('OSM', NOW);
    expect(first.allowed).toBe(true);
    expect(first.used).toBe(1);
    expect(first.remaining).toBe(0);
    expect(first.exhausted).toBe(true);
    expect(first.reason).toBe('OK');
    expect(redis.store.get('quota:OSM:2026-12-21')).toBe('1');

    const second = await quota.consume('OSM', NOW);
    expect(second.allowed).toBe(false);
    expect(second.exhausted).toBe(true);
    expect(second.reason).toBe('EXHAUSTED');
    expect(second.used).toBe(1);

    expect(await quota.shouldSkip('OSM', NOW)).toBe(true);
    expect(await quota.isAvailable('OSM', NOW)).toBe(true);
  });

  it('resets counts on the next UTC day', async () => {
    const redis = createFakeRedis();
    const quota = new ProviderQuota({
      client: {} as PrismaClient,
      redis,
      env: { OSM_DAILY_LIMIT: '1' },
    });

    await quota.consume('OSM', NOW);
    expect(await quota.isExhausted('OSM', NOW)).toBe(true);

    const nextDay = new Date('2026-12-22T00:05:00.000Z');
    expect(await quota.isExhausted('OSM', nextDay)).toBe(false);
    expect((await quota.consume('OSM', nextDay)).allowed).toBe(true);
  });

  it('allows unlimited consumption when no limit is configured', async () => {
    const redis = createFakeRedis();
    const quota = new ProviderQuota({
      client: {} as PrismaClient,
      redis,
      env: {},
    });

    const result = await quota.consume('BRAVE_SEARCH', NOW);
    expect(result.allowed).toBe(true);
    expect(result.limit).toBeNull();
    expect(result.exhausted).toBe(false);
  });

  it('falls back to AppSetting when Redis is unavailable', async () => {
    const { client } = createFakeAppSettingClient();
    const quota = new ProviderQuota({
      client,
      redis: null,
      env: { PLACES_DAILY_LIMIT: '2' },
    });

    const first = await quota.consume('GOOGLE_PLACES', NOW);
    const second = await quota.consume('GOOGLE_PLACES', NOW);
    const third = await quota.consume('GOOGLE_PLACES', NOW);

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
    expect(third.allowed).toBe(false);
    expect(await quota.getUsage('GOOGLE_PLACES', NOW)).toBe(2);
  });

  it('falls back to AppSetting when Redis throws', async () => {
    const brokenRedis: ProviderQuotaRedis = {
      get: vi.fn(async () => {
        throw new Error('redis down');
      }),
      set: vi.fn(async () => {
        throw new Error('redis down');
      }),
      incr: vi.fn(async () => {
        throw new Error('redis down');
      }),
      expire: vi.fn(async () => {
        throw new Error('redis down');
      }),
      del: vi.fn(async () => {
        throw new Error('redis down');
      }),
    };
    const { client } = createFakeAppSettingClient();
    const quota = new ProviderQuota({
      client,
      redis: brokenRedis,
      env: { OSM_DAILY_LIMIT: '3' },
    });

    const result = await quota.consume('OSM', NOW);
    expect(result.allowed).toBe(true);
    expect(result.used).toBe(1);
    expect(await quota.getUsage('OSM', NOW)).toBe(1);
  });

  it('fails closed when both Redis and AppSetting are unavailable', async () => {
    const quota = new ProviderQuota({
      client: {} as PrismaClient,
      redis: null,
      env: { OSM_DAILY_LIMIT: '5' },
    });

    const status = await quota.check('OSM', NOW);
    expect(status).toMatchObject({
      available: false,
      exhausted: true,
      reason: 'UNAVAILABLE',
      used: null,
      remaining: null,
    });

    const result = await quota.consume('OSM', NOW);
    expect(result.allowed).toBe(false);
    expect(await quota.shouldSkip('OSM', NOW)).toBe(true);
  });
});

describe('ProviderQuota cooldowns', () => {
  it('defaults to a 3600 second cooldown and expires over time', async () => {
    const redis = createFakeRedis();
    const quota = new ProviderQuota({
      client: {} as PrismaClient,
      redis,
      env: {},
    });

    expect(quota.getCooldownSeconds()).toBe(
      DEFAULT_AI_PROVIDER_COOLDOWN_SECONDS
    );
    expect(DEFAULT_AI_PROVIDER_COOLDOWN_SECONDS).toBe(3600);

    await quota.setCooldown('gemini', undefined, NOW);
    expect(await quota.isInCooldown('gemini', NOW)).toBe(true);
    const until = await quota.getCooldownUntil('gemini', NOW);
    expect(until?.getTime()).toBe(NOW.getTime() + 3600 * 1000);

    expect(
      await quota.isInCooldown('gemini', new Date(NOW.getTime() + 3600 * 1000))
    ).toBe(false);
  });

  it('honors AI_PROVIDER_COOLDOWN_SECONDS', async () => {
    const redis = createFakeRedis();
    const quota = new ProviderQuota({
      client: {} as PrismaClient,
      redis,
      env: { AI_PROVIDER_COOLDOWN_SECONDS: '60' },
    });

    expect(quota.getCooldownSeconds()).toBe(60);
    await quota.setCooldown('grok', undefined, NOW);
    expect(
      await quota.isInCooldown('grok', new Date(NOW.getTime() + 30_000))
    ).toBe(true);
    expect(
      await quota.isInCooldown('grok', new Date(NOW.getTime() + 61_000))
    ).toBe(false);
  });

  it('stores cooldowns in AppSetting when Redis is absent and clears them', async () => {
    const { client } = createFakeAppSettingClient();
    const quota = new ProviderQuota({
      client,
      redis: null,
      env: {},
    });

    await quota.setCooldown('mock', 120, NOW);
    expect(await quota.isInCooldown('mock', NOW)).toBe(true);

    await quota.clearCooldown('mock');
    expect(await quota.isInCooldown('mock', NOW)).toBe(false);
  });
});
