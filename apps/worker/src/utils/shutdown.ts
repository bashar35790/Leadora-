export interface ClosableWorker {
  name?: string;
  pause?: (doNotWaitActive?: boolean) => Promise<void>;
  close: (force?: boolean) => Promise<void>;
}

export interface ClosableQueue {
  name?: string;
  close: () => Promise<void>;
}

export interface ClosableQueueRegistry {
  all: readonly ClosableQueue[];
}

export interface DisconnectableDatabase {
  $disconnect: () => Promise<void>;
}

export interface ClosableRedis {
  quit: () => Promise<unknown>;
  disconnect?: () => void;
}

export interface ShutdownLogger {
  log: (message: string) => void;
  error: (message: string, error?: unknown) => void;
}

export interface GracefulShutdownOptions {
  workers: readonly ClosableWorker[];
  queues: ClosableQueueRegistry;
  redis: ClosableRedis;
  database?: DisconnectableDatabase;
  timeoutMs?: number;
  logger?: ShutdownLogger;
}

export interface SignalRegistrationOptions {
  target?: Pick<NodeJS.Process, 'on' | 'off'>;
  logger?: ShutdownLogger;
  exit?: (code: number) => void;
}

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 30_000;

export function createGracefulShutdown(
  options: GracefulShutdownOptions
): (signal?: string) => Promise<void> {
  const logger = options.logger ?? console;
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  let inFlightShutdown: Promise<void> | null = null;

  const runShutdown = async (signal?: string): Promise<void> => {
    const errors: unknown[] = [];

    if (signal) {
      logger.log(
        `[DokanMela Worker] Received ${signal}, starting graceful shutdown...`
      );
    }

    // 1. Pause queue consumption so no new jobs are fetched while draining.
    if (options.workers.length > 0) {
      logger.log(
        `[DokanMela Worker] Pausing consumption on ${options.workers.length} worker(s)...`
      );
      const pauseResults = await Promise.allSettled(
        options.workers.map(worker =>
          typeof worker.pause === 'function'
            ? worker.pause(true)
            : Promise.resolve()
        )
      );
      for (const result of pauseResults) {
        if (result.status === 'rejected') {
          errors.push(result.reason);
        }
      }

      // 2. Allow in-flight jobs to complete and close worker connections.
      logger.log(
        '[DokanMela Worker] Waiting for active jobs to finish and closing workers...'
      );
      const closeResults = await Promise.allSettled(
        options.workers.map(worker => worker.close())
      );
      for (const result of closeResults) {
        if (result.status === 'rejected') {
          errors.push(result.reason);
        }
      }
    }

    // 3. Close BullMQ queue publisher connections.
    if (options.queues.all.length > 0) {
      logger.log(
        `[DokanMela Worker] Closing ${options.queues.all.length} queue connection(s)...`
      );
      const queueResults = await Promise.allSettled(
        options.queues.all.map(queue => queue.close())
      );
      for (const result of queueResults) {
        if (result.status === 'rejected') {
          errors.push(result.reason);
        }
      }
    }

    // 4. Disconnect Prisma database client.
    if (options.database) {
      logger.log('[DokanMela Worker] Disconnecting database client...');
      try {
        await options.database.$disconnect();
      } catch (error) {
        errors.push(error);
      }
    }

    // 5. Close Redis client cleanly, forcing disconnect only if quit fails.
    logger.log('[DokanMela Worker] Closing Redis connection...');
    try {
      await options.redis.quit();
    } catch (error) {
      errors.push(error);
      options.redis.disconnect?.();
    }

    if (errors.length > 0) {
      const firstError = errors[0];
      logger.error(
        '[DokanMela Worker] Graceful shutdown completed with errors:',
        firstError
      );
      throw firstError instanceof Error
        ? firstError
        : new Error(String(firstError));
    }

    logger.log('[DokanMela Worker] Graceful shutdown complete');
  };

  return (signal?: string): Promise<void> => {
    if (inFlightShutdown) {
      return inFlightShutdown;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      if (timeoutMs <= 0) {
        return;
      }
      timer = setTimeout(() => {
        options.redis.disconnect?.();
        reject(
          new Error(`Worker graceful shutdown timed out after ${timeoutMs}ms`)
        );
      }, timeoutMs);
    });

    inFlightShutdown = Promise.race([
      runShutdown(signal),
      timeoutPromise,
    ]).finally(() => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
    });

    return inFlightShutdown;
  };
}

export function registerShutdownHandlers(
  shutdown: (signal?: string) => Promise<void>,
  options: SignalRegistrationOptions = {}
): () => void {
  const target = options.target ?? process;
  const logger = options.logger ?? console;
  const exit = options.exit ?? ((code: number) => process.exit(code));
  let signalTriggered = false;

  const handleSignal = (signal: NodeJS.Signals) => {
    if (signalTriggered) {
      return;
    }
    signalTriggered = true;

    void shutdown(signal)
      .then(() => {
        exit(0);
      })
      .catch(error => {
        logger.error(`[DokanMela Worker] Shutdown failed on ${signal}:`, error);
        exit(1);
      });
  };

  const onSigint = () => handleSignal('SIGINT');
  const onSigterm = () => handleSignal('SIGTERM');

  target.on('SIGINT', onSigint);
  target.on('SIGTERM', onSigterm);

  return () => {
    target.off('SIGINT', onSigint);
    target.off('SIGTERM', onSigterm);
  };
}
