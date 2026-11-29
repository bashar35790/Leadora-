import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '@dokanmela/db';

const databaseReady = process.env.__TEST_DATABASE_READY === 'true';
const expectedDatabase = (() => {
  try {
    return decodeURIComponent(
      new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\/+/, '')
    );
  } catch {
    return '';
  }
})();

describe.skipIf(!databaseReady)('Test database harness', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('connects to the isolated test database', async () => {
    const [row] = await prisma.$queryRaw<Array<{ current_database: string }>>`
      SELECT current_database()
    `;

    expect(row.current_database).toBe(expectedDatabase);
  });

  it('has applied the Prisma schema to the test database', async () => {
    const [row] = await prisma.$queryRaw<Array<{ table: string | null }>>`
      SELECT to_regclass('public."User"')::text AS "table"
    `;

    expect(row.table).not.toBeNull();
  });
});
