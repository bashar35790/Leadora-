import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { CacheService, CACHE_KEYS, CACHE_TTL } from './cache.service.js';

interface CacheServiceInternals {
  client: unknown;
  connected: boolean;
}

describe('CacheService', () => {
  let cacheService: CacheService;
  const mockRedis = {
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    exists: vi.fn(),
    scanStream: vi.fn(),
    quit: vi.fn(),
    on: vi.fn(),
    connect: vi.fn(),
  };

  function internals(): CacheServiceInternals {
    return cacheService as unknown as CacheServiceInternals;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    cacheService = new CacheService();
    // Mock the Redis client
    internals().client = mockRedis;
    internals().connected = true;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('get', () => {
    it('returns null when not connected', async () => {
      internals().connected = false;
      const result = await cacheService.get('test-key');
      expect(result).toBeNull();
    });

    it('returns parsed value when found', async () => {
      mockRedis.get.mockResolvedValue(JSON.stringify({ foo: 'bar' }));
      const result = await cacheService.get<{ foo: string }>('test-key');
      expect(result).toEqual({ foo: 'bar' });
    });

    it('returns null when key not found', async () => {
      mockRedis.get.mockResolvedValue(null);
      const result = await cacheService.get('test-key');
      expect(result).toBeNull();
    });

    it('returns null on Redis error (fail-open)', async () => {
      mockRedis.get.mockRejectedValue(new Error('Redis error'));
      const result = await cacheService.get('test-key');
      expect(result).toBeNull();
    });
  });

  describe('set', () => {
    it('does nothing when not connected', async () => {
      internals().connected = false;
      await cacheService.set('test-key', { foo: 'bar' }, 60);
      expect(mockRedis.set).not.toHaveBeenCalled();
    });

    it('sets value with TTL', async () => {
      await cacheService.set('test-key', { foo: 'bar' }, 60);
      expect(mockRedis.set).toHaveBeenCalledWith(
        'test-key',
        JSON.stringify({ foo: 'bar' }),
        'EX',
        60
      );
    });

    it('fails silently on Redis error (fail-open)', async () => {
      mockRedis.set.mockRejectedValue(new Error('Redis error'));
      await expect(
        cacheService.set('test-key', { foo: 'bar' }, 60)
      ).resolves.toBeUndefined();
    });
  });

  describe('del', () => {
    it('does nothing when not connected', async () => {
      internals().connected = false;
      await cacheService.del('test-key');
      expect(mockRedis.del).not.toHaveBeenCalled();
    });

    it('deletes key', async () => {
      await cacheService.del('test-key');
      expect(mockRedis.del).toHaveBeenCalledWith('test-key');
    });
  });

  describe('exists', () => {
    it('returns false when not connected', async () => {
      internals().connected = false;
      const result = await cacheService.exists('test-key');
      expect(result).toBe(false);
    });

    it('returns true when key exists', async () => {
      mockRedis.exists.mockResolvedValue(1);
      const result = await cacheService.exists('test-key');
      expect(result).toBe(true);
    });

    it('returns false when key does not exist', async () => {
      mockRedis.exists.mockResolvedValue(0);
      const result = await cacheService.exists('test-key');
      expect(result).toBe(false);
    });
  });

  describe('invalidatePattern', () => {
    it('returns 0 when not connected', async () => {
      internals().connected = false;
      const result = await cacheService.invalidatePattern('pattern-*');
      expect(result).toBe(0);
    });

    it('scans and deletes matching keys', async () => {
      const keys = ['pattern-1', 'pattern-2'];
      mockRedis.scanStream.mockReturnValue({
        [Symbol.asyncIterator]: async function* () {
          for (const key of keys) {
            yield key;
          }
        },
      });
      mockRedis.del.mockResolvedValue(1);

      const result = await cacheService.invalidatePattern('pattern-*');
      expect(result).toBe(2);
      expect(mockRedis.del).toHaveBeenCalledTimes(2);
    });
  });

  describe('CACHE_KEYS', () => {
    it('generates website check key', () => {
      expect(CACHE_KEYS.websiteCheck('example.com')).toBe(
        'website-check:example.com'
      );
    });

    it('generates analytics overview key', () => {
      expect(CACHE_KEYS.analyticsOverview()).toBe('analytics:overview');
    });

    it('generates AI qualification key', () => {
      expect(CACHE_KEYS.aiQualification('lead-123')).toBe('ai-qual:lead-123');
    });
  });

  describe('CACHE_TTL', () => {
    it('has correct website check TTL (24 hours)', () => {
      expect(CACHE_TTL.WEBSITE_CHECK).toBe(86_400);
    });

    it('has correct analytics overview TTL (60 seconds)', () => {
      expect(CACHE_TTL.ANALYTICS_OVERVIEW).toBe(60);
    });
  });
});
