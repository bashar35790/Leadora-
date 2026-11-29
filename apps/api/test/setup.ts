import {
  databaseLocation,
  isDatabaseReachable,
  testDatabaseUrl,
} from './test-database.js';

// Importing `test-database` configures the isolated test environment
// (NODE_ENV=test and DATABASE_URL=TEST_DATABASE_URL) before any Prisma client
// or application module is loaded by a test file.
process.env.USE_MOCK_PROVIDERS = 'true';

const reachable = await isDatabaseReachable();

process.env.__TEST_DATABASE_READY = reachable ? 'true' : 'false';

if (!reachable) {
  console.warn(
    `[test-setup] PostgreSQL is not reachable at ${testDatabaseUrl}. ` +
      `Database-backed tests that target "${databaseLocation.database}" will be skipped.`
  );
}
