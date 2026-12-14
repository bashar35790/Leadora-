import {
  databaseLocation,
  isDatabaseReachable,
  isDedicatedTestDatabase,
  testDatabaseUrl,
} from './test-database.js';

// Importing `test-database` configures the isolated test environment
// (NODE_ENV=test and DATABASE_URL=TEST_DATABASE_URL) before any Prisma client
// or application module is loaded by a test file.
process.env.USE_MOCK_PROVIDERS = 'true';

const dedicatedTestDb = isDedicatedTestDatabase();
const reachable = dedicatedTestDb ? await isDatabaseReachable() : false;

process.env.__TEST_DATABASE_READY =
  dedicatedTestDb && reachable && process.env.SKIP_TEST_DB_SETUP !== 'true'
    ? 'true'
    : 'false';

if (!dedicatedTestDb) {
  console.warn(
    `[test-setup] TEST_DATABASE_URL targets non-test database "${databaseLocation.database}". ` +
      'Database-backed tests will be skipped.'
  );
} else if (!reachable) {
  console.warn(
    `[test-setup] PostgreSQL is not reachable at ${testDatabaseUrl}. ` +
      `Database-backed tests that target "${databaseLocation.database}" will be skipped.`
  );
}
