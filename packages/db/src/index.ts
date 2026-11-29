import { PrismaClient } from '@prisma/client';

declare global {
  // Allow global var declarations across module reloads in development
  var __prismaClient: PrismaClient | undefined;
}

export const prisma =
  globalThis.__prismaClient ||
  new PrismaClient({
    log:
      process.env.NODE_ENV === 'development'
        ? ['query', 'error', 'warn']
        : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalThis.__prismaClient = prisma;
}

export * from '@prisma/client';
