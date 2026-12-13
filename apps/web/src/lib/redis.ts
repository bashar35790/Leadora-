import { Redis } from '@upstash/redis';

const REST_URL_ENV = 'UPSTASH_REDIS_REST_URL';
const REST_TOKEN_ENV = 'UPSTASH_REDIS_REST_TOKEN';

function readCredentials(): { url: string; token: string } {
  const url = process.env[REST_URL_ENV]?.trim();
  const token = process.env[REST_TOKEN_ENV]?.trim();

  if (!url || !token) {
    throw new Error(
      `Upstash Redis is not configured. Set ${REST_URL_ENV} and ${REST_TOKEN_ENV} in the root .env file.`
    );
  }

  return { url, token };
}

export function isRedisConfigured(): boolean {
  return Boolean(
    process.env[REST_URL_ENV]?.trim() && process.env[REST_TOKEN_ENV]?.trim()
  );
}

let client: Redis | undefined;

/**
 * Returns the shared Upstash Redis client, creating it on first use.
 *
 * The client is created lazily so that importing this module never fails a
 * build when the Upstash environment variables are absent (for example during
 * static analysis). A Redis operation without configuration throws a clear
 * error instead of making an unauthenticated request.
 */
export function getRedis(): Redis {
  if (!client) {
    const { url, token } = readCredentials();
    client = new Redis({
      url,
      token,
      enableAutoPipelining: true,
    });
  }

  return client;
}

/**
 * Ergonomic singleton for `import { redis } from '@/lib/redis'`.
 *
 * Property access is forwarded to the lazily created client, so the first
 * command (`redis.get(...)`, `redis.set(...)`, etc.) performs initialization.
 */
export const redis: Redis = new Proxy({} as Redis, {
  get(_target, property) {
    const instance = getRedis();
    const value = Reflect.get(instance, property, instance);

    return typeof value === 'function' ? value.bind(instance) : value;
  },
});
