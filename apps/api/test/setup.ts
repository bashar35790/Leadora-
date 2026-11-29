import { execSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(currentDir, '..');
const workspaceRoot = path.resolve(apiDir, '../..');
const dbPackageDir = path.join(workspaceRoot, 'packages', 'db');

const DEFAULT_TEST_DATABASE_URL =
  'postgresql://postgres:postgres@localhost:5432/dokanmela_test?schema=public';

dotenv.config({ path: path.join(workspaceRoot, '.env') });
dotenv.config({ path: path.join(apiDir, '.env') });

// Force test isolation before any Prisma client is constructed.
process.env.NODE_ENV = 'test';
const testDatabaseUrl = process.env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL;
process.env.DATABASE_URL = testDatabaseUrl;

function isDatabaseReachable(databaseUrl: string): Promise<boolean> {
  return new Promise(resolve => {
    let hostname = 'localhost';
    let port = 5432;

    try {
      const url = new URL(databaseUrl);
      hostname = url.hostname;
      port = Number(url.port) || 5432;
    } catch {
      // Fall back to local defaults if the URL cannot be parsed.
    }

    const socket = net.connect({ host: hostname, port });

    const finish = (reachable: boolean): void => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(reachable);
    };

    socket.setTimeout(1_000);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function migrateTestDatabase(): Promise<void> {
  if (process.env.SKIP_TEST_DB_SETUP === 'true') {
    console.warn('[test-setup] SKIP_TEST_DB_SETUP=true; skipping migrations.');
    return;
  }

  const reachable = await isDatabaseReachable(testDatabaseUrl);

  if (!reachable) {
    console.warn(
      `[test-setup] PostgreSQL is not reachable at ${testDatabaseUrl}. ` +
        'Skipping test database migrations; database-backed tests will fail.'
    );
    return;
  }

  try {
    execSync('pnpm exec prisma migrate deploy', {
      cwd: dbPackageDir,
      env: {
        ...process.env,
        NODE_ENV: 'test',
        DATABASE_URL: testDatabaseUrl,
      },
      stdio: 'pipe',
    });
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    throw new Error(
      `[test-setup] Failed to apply migrations to the test database ` +
        `(${testDatabaseUrl}). Ensure the "dokanmela_test" database exists. ` +
        `Details: ${details}`
    );
  }
}

declare global {
  var __dokanmelaTestDbReady: Promise<void> | undefined;
}

globalThis.__dokanmelaTestDbReady ??= migrateTestDatabase();
await globalThis.__dokanmelaTestDbReady;
