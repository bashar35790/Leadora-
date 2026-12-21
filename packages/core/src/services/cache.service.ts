import Redis from 'ioredis';

/**
 * Fail-open Redis caching service.
 *
 * - If Redis is unavailable, operations continue without caching (no throwing)
 * - Supports cache bypass via `?refresh=true` query parameter
 * - TTL-based expiration with configurable keys
 * - Tracks AI qualification evidence hash to skip unchanged re-qualifications
 */
export class CacheService {
  private client: Redis | null = null;
  private connected = false;
  private connecting = false;

  constructor() {}

  /**
   * Initialize the Redis connection.
   * Non-blocking - failures are logged but don't throw.
   */
  async connect(redisUrl: string): Promise<void> {
    if (this.client || this.connecting) {
      return;
    }

    this.connecting = true;

    try {
      this.client = new Redis(redisUrl, {
        maxRetriesPerRequest: 1,
        enableReadyCheck: true,
        lazyConnect: true,
        retryStrategy: () => null, // Disable auto-retry to fail fast
      });

      this.client.on('error', (err: Error) => {
        this.connected = false;
        console.warn('[CacheService] Redis connection error:', err.message);
      });

      this.client.on('connect', () => {
        this.connected = true;
        console.log('[CacheService] Redis connected');
      });

      this.client.on('close', () => {
        this.connected = false;
      });

      await this.client.connect();
    } catch (error) {
      console.warn(
        '[CacheService] Failed to connect to Redis, caching disabled:',
        error
      );
      this.client = null;
      this.connected = false;
    } finally {
      this.connecting = false;
    }
  }

  /**
   * Check if cache is available and connected.
   */
  isReady(): boolean {
    return this.connected && this.client !== null;
  }

  /**
   * Get a value from cache.
   * Returns null if not found, Redis unavailable, or any error occurs (fail-open).
   */
  async get<T>(key: string): Promise<T | null> {
    if (!this.isReady()) {
      return null;
    }

    try {
      const value = await this.client!.get(key);
      return value ? (JSON.parse(value) as T) : null;
    } catch (error) {
      console.warn(`[CacheService] Cache GET failed for key "${key}":`, error);
      return null;
    }
  }

  /**
   * Set a value in cache with TTL.
   * Silently fails if Redis unavailable (fail-open).
   */
  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    if (!this.isReady()) {
      return;
    }

    try {
      await this.client!.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      console.warn(`[CacheService] Cache SET failed for key "${key}":`, error);
    }
  }

  /**
   * Delete a key from cache.
   * Silently fails if Redis unavailable (fail-open).
   */
  async del(key: string): Promise<void> {
    if (!this.isReady()) {
      return;
    }

    try {
      await this.client!.del(key);
    } catch (error) {
      console.warn(`[CacheService] Cache DEL failed for key "${key}":`, error);
    }
  }

  /**
   * Check if a key exists in cache.
   */
  async exists(key: string): Promise<boolean> {
    if (!this.isReady()) {
      return false;
    }

    try {
      const result = await this.client!.exists(key);
      return result === 1;
    } catch (error) {
      console.warn(
        `[CacheService] Cache EXISTS failed for key "${key}":`,
        error
      );
      return false;
    }
  }

  /**
   * Invalidate all keys matching a pattern.
   * Uses SCAN for safe iteration.
   */
  async invalidatePattern(pattern: string): Promise<number> {
    if (!this.isReady()) {
      return 0;
    }

    let deletedCount = 0;

    try {
      for await (const key of this.client!.scanStream({
        match: pattern,
        count: 100,
      })) {
        if (key) {
          await this.client!.del(key);
          deletedCount++;
        }
      }
    } catch (error) {
      console.warn(
        `[CacheService] Cache invalidation failed for pattern "${pattern}":`,
        error
      );
    }

    return deletedCount;
  }

  /**
   * Gracefully disconnect from Redis.
   */
  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.quit();
      this.client = null;
      this.connected = false;
    }
  }
}

// Singleton instance
export const cacheService = new CacheService();

/**
 * Cache key constants for consistent naming across the application.
 */
export const CACHE_KEYS = {
  /** Website verification results: `website-check:${normalizedDomain}` (24h TTL) */
  websiteCheck: (normalizedDomain: string) =>
    `website-check:${normalizedDomain}`,

  /** Analytics overview: per-user key `analytics:overview:${userId}` (60s TTL) */
  analyticsOverview: (userId?: string) =>
    userId ? `analytics:overview:${userId}` : 'analytics:overview',

  /** AI qualification evidence hash: `ai-qual:${leadId}` (no TTL, manual invalidation) */
  aiQualification: (leadId: string) => `ai-qual:${leadId}`,
} as const;

/**
 * Default TTL values in seconds.
 */
export const CACHE_TTL = {
  WEBSITE_CHECK: 86_400, // 24 hours
  ANALYTICS_OVERVIEW: 60, // 1 minute
} as const;

/**
 * Type for cached website check result.
 */
export interface CachedWebsiteCheck {
  status: string;
  websiteUrl: string | null;
  normalizedDomain: string | null;
  checkedAt: string;
  evidenceUrl: string | null;
  evidenceSnippet: string | null;
  reason: string;
}

/**
 * Type for cached analytics overview.
 */
export interface CachedAnalyticsOverview {
  totalLeads: number;
  noWebsiteCount: number;
  verifiedPhoneCount: number;
  highPotentialCount: number;
  scoreDistribution: Record<string, number>;
  categoryBreakdown: Record<string, number>;
  generatedAt: string;
}
