import {
  assertDedicatedTestDatabase,
  databaseLocation,
  isDatabaseReachable,
  prepareTestDatabase,
  testDatabaseUrl,
} from './test-database.js';

/**
 * Runs once per Vitest invocation (before any test file) to prepare the
 * isolated test database. Keeping the expensive schema sync here avoids
 * repeating it for every test file.
 */
export default async function globalSetup(): Promise<void> {
  if (process.env.SKIP_TEST_DB_SETUP === 'true') {
    console.warn('[test-setup] SKIP_TEST_DB_SETUP=true; skipping migrations.');
    return;
  }

  const reachable = await isDatabaseReachable();

  if (!reachable) {
    console.warn(
      `[test-setup] PostgreSQL is not reachable at ${testDatabaseUrl}. ` +
        'Skipping test database schema setup; database-backed tests will be skipped.'
    );
    return;
  }

  assertDedicatedTestDatabase();

  try {
    prepareTestDatabase();
  } catch (error) {
    const details = error instanceof Error ? error.message : String(error);
    throw new Error(
      `[test-setup] Failed to apply the schema to the test database ` +
        `(${testDatabaseUrl}). Ensure PostgreSQL is running and that the ` +
        `"${databaseLocation.database}" database is available. Details: ${details}`
    );
  }
}
