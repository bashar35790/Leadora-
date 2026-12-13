import { EventEmitter } from 'node:events';
import { describe, it, expect, vi } from 'vitest';
import {
  createGracefulShutdown,
  registerShutdownHandlers,
} from '../src/utils/shutdown.js';

describe('Worker graceful shutdown handlers', () => {
  it('pauses consumption, drains active jobs, closes queues, disconnects DB, and quits Redis in order', async () => {
    const events: string[] = [];
    let releaseActiveJob!: () => void;
    const activeJobDone = new Promise<void>(resolve => {
      releaseActiveJob = resolve;
    });

    const workers = [
      {
        name: 'discovery-queue',
        pause: vi.fn(async () => {
          events.push('worker:pause');
        }),
        close: vi.fn(async () => {
          events.push('worker:close:start');
          await activeJobDone;
          events.push('worker:close:end');
        }),
      },
    ];

    const queues = {
      all: [
        {
          name: 'discovery-queue',
          close: vi.fn(async () => {
            events.push('queue:close');
          }),
        },
      ],
    };

    const database = {
      $disconnect: vi.fn(async () => {
        events.push('db:disconnect');
      }),
    };

    const redis = {
      quit: vi.fn(async () => {
        events.push('redis:quit');
        return 'OK';
      }),
      disconnect: vi.fn(),
    };

    const logs: string[] = [];
    const shutdown = createGracefulShutdown({
      workers,
      queues,
      database,
      redis,
      logger: {
        log: msg => logs.push(msg),
        error: vi.fn(),
      },
    });

    const pending = shutdown('SIGTERM');
    await vi.waitFor(() =>
      expect(events).toEqual(['worker:pause', 'worker:close:start'])
    );
    expect(database.$disconnect).not.toHaveBeenCalled();
    expect(redis.quit).not.toHaveBeenCalled();

    releaseActiveJob();
    await pending;

    expect(events).toEqual([
      'worker:pause',
      'worker:close:start',
      'worker:close:end',
      'queue:close',
      'db:disconnect',
      'redis:quit',
    ]);
    expect(logs.some(line => line.includes('SIGTERM'))).toBe(true);
    expect(logs.some(line => line.includes('Graceful shutdown complete'))).toBe(
      true
    );
  });

  it('is idempotent when triggered by duplicate signals', async () => {
    const workerClose = vi.fn(async () => undefined);
    const queueClose = vi.fn(async () => undefined);
    const dbDisconnect = vi.fn(async () => undefined);
    const redisQuit = vi.fn(async () => 'OK');

    const shutdown = createGracefulShutdown({
      workers: [{ name: 'discovery-queue', close: workerClose }],
      queues: { all: [{ close: queueClose }] },
      database: { $disconnect: dbDisconnect },
      redis: { quit: redisQuit },
      logger: { log: vi.fn(), error: vi.fn() },
    });

    await Promise.all([shutdown('SIGINT'), shutdown('SIGTERM')]);

    expect(workerClose).toHaveBeenCalledTimes(1);
    expect(queueClose).toHaveBeenCalledTimes(1);
    expect(dbDisconnect).toHaveBeenCalledTimes(1);
    expect(redisQuit).toHaveBeenCalledTimes(1);
  });

  it('continues disconnecting DB and Redis even when closing a worker fails', async () => {
    const dbDisconnect = vi.fn(async () => undefined);
    const redisQuit = vi.fn(async () => 'OK');

    const shutdown = createGracefulShutdown({
      workers: [
        {
          name: 'verification-queue',
          close: vi.fn(async () => {
            throw new Error('Worker close failed');
          }),
        },
      ],
      queues: { all: [] },
      database: { $disconnect: dbDisconnect },
      redis: { quit: redisQuit },
      logger: { log: vi.fn(), error: vi.fn() },
    });

    await expect(shutdown('SIGTERM')).rejects.toThrow('Worker close failed');
    expect(dbDisconnect).toHaveBeenCalledTimes(1);
    expect(redisQuit).toHaveBeenCalledTimes(1);
  });

  it('enforces shutdown timeout and forces Redis disconnect if a job hangs', async () => {
    const redisDisconnect = vi.fn();

    const shutdown = createGracefulShutdown({
      workers: [
        {
          name: 'discovery-queue',
          close: () => new Promise(() => {}),
        },
      ],
      queues: { all: [] },
      redis: {
        quit: vi.fn(async () => 'OK'),
        disconnect: redisDisconnect,
      },
      timeoutMs: 25,
      logger: { log: vi.fn(), error: vi.fn() },
    });

    await expect(shutdown('SIGTERM')).rejects.toThrow(/timed out/i);
    expect(redisDisconnect).toHaveBeenCalledTimes(1);
  });

  it('registers SIGINT and SIGTERM listeners that exit 0 on clean drain and 1 on failure', async () => {
    const emitter = new EventEmitter();
    const exit = vi.fn();
    const shutdown = vi.fn(async () => undefined);

    const unregister = registerShutdownHandlers(shutdown, {
      target: emitter as unknown as NodeJS.Process,
      exit,
      logger: { log: vi.fn(), error: vi.fn() },
    });

    emitter.emit('SIGTERM');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));
    expect(shutdown).toHaveBeenCalledWith('SIGTERM');

    unregister();
    expect(emitter.listenerCount('SIGINT')).toBe(0);
    expect(emitter.listenerCount('SIGTERM')).toBe(0);

    const failingShutdown = vi.fn(async () => {
      throw new Error('Drain failure');
    });
    const exitError = vi.fn();
    const unregisterError = registerShutdownHandlers(failingShutdown, {
      target: emitter as unknown as NodeJS.Process,
      exit: exitError,
      logger: { log: vi.fn(), error: vi.fn() },
    });

    emitter.emit('SIGINT');
    await vi.waitFor(() => expect(exitError).toHaveBeenCalledWith(1));
    expect(failingShutdown).toHaveBeenCalledWith('SIGINT');
    unregisterError();
  });
});
