import { execSync } from 'node:child_process';
import fs from 'node:fs';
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

export const testDatabaseUrl =
  process.env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL;
process.env.DATABASE_URL = testDatabaseUrl;

export interface DatabaseLocation {
  hostname: string;
  port: number;
  database: string;
}

function parseDatabaseLocation(databaseUrl: string): DatabaseLocation {
  try {
    const url = new URL(databaseUrl);
    const database = decodeURIComponent(url.pathname.replace(/^\/+/, ''));

    return {
      hostname: url.hostname || 'localhost',
      port: Number(url.port) || 5432,
      database,
    };
  } catch {
    return { hostname: 'localhost', port: 5432, database: '' };
  }
}

export const databaseLocation = parseDatabaseLocation(testDatabaseUrl);

export function isDedicatedTestDatabase(): boolean {
  if (process.env.ALLOW_NON_TEST_DATABASE === 'true') {
    return true;
  }

  return /test/i.test(databaseLocation.database);
}

/**
 * Refuse to run destructive schema syncs against anything that does not look
 * like a dedicated test database. This protects a developer from accidentally
 * pointing TEST_DATABASE_URL at their development or production database.
 */
export function assertDedicatedTestDatabase(): void {
  if (!isDedicatedTestDatabase()) {
    throw new Error(
      `[test-setup] Refusing to run against "${databaseLocation.database}" because it does not look like a test database. ` +
        'Set TEST_DATABASE_URL to a database whose name contains "test" (for example "dokanmela_test"), ' +
        'or set ALLOW_NON_TEST_DATABASE=true to override.'
    );
  }
}

export function isDatabaseReachable(): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.connect({
      host: databaseLocation.hostname,
      port: databaseLocation.port,
    });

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

function runPrismaCommand(command: string): void {
  execSync(command, {
    cwd: dbPackageDir,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: testDatabaseUrl,
    },
    stdio: 'pipe',
  });
}

function hasMigrationFiles(): boolean {
  const migrationsDir = path.join(dbPackageDir, 'prisma', 'migrations');

  if (!fs.existsSync(migrationsDir)) {
    return false;
  }

  return fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .some(
      entry =>
        entry.isDirectory() &&
        fs.existsSync(path.join(migrationsDir, entry.name, 'migration.sql'))
    );
}

/**
 * Applies the schema to the isolated test database.
 *
 * `prisma migrate deploy` is the source of truth for schema history, so it is
 * applied whenever migrations exist. Because this repository does not ship an
 * initial migration yet, we fall back to `prisma db push` to guarantee the test
 * database reflects the current `schema.prisma`. `db push` is idempotent and
 * will create the database when it does not exist, so no manual provisioning
 * is required.
 */
export function prepareTestDatabase(): void {
  if (hasMigrationFiles()) {
    runPrismaCommand('pnpm exec prisma migrate deploy');
  }

  runPrismaCommand(
    'pnpm exec prisma db push --skip-generate --accept-data-loss'
  );
}
