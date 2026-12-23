import { vi } from 'vitest';

interface AuthUserLookupArgs {
  where?: { id?: string };
}

/**
 * Default `prisma.user.findUnique` mock for authenticated route tests.
 * `requireAuth` loads the current user from the database so stale JWTs are
 * rejected instead of violating foreign keys.
 */
export function authUserLookupMock() {
  return vi.fn(async ({ where }: AuthUserLookupArgs = {}) => {
    const id = where?.id;
    if (!id) {
      return null;
    }

    return {
      id,
      email: `${id}@dokanmela.local`,
      name: `User ${id}`,
      role: id === 'admin-1' ? 'ADMIN' : 'MEMBER',
    };
  });
}
