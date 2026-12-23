import { Request, RequestHandler, Response, NextFunction } from 'express';
import { prisma } from '@dokanmela/db';
import { Role } from '@dokanmela/shared';
import {
  AUTH_COOKIE_NAME,
  getClearCookieOptions,
  verifyAuthToken,
} from '../services/auth.service.js';
import { AppError } from './errorHandler.js';

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token: unknown = req.cookies?.[AUTH_COOKIE_NAME];

    if (typeof token !== 'string' || token.length === 0) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const claims = verifyAuthToken(token);

    if (!claims) {
      res.clearCookie(AUTH_COOKIE_NAME, getClearCookieOptions());
      next(new AppError('Invalid or expired session', 401, 'UNAUTHORIZED'));
      return;
    }

    // A JWT can outlive the database row it refers to (e.g. after a local
    // database reset/reseed or switching between local and hosted databases).
    // Verify the user still exists and use the fresh database record so writes
    // such as `SearchJob.createdById` never violate foreign key constraints.
    const user = await prisma.user.findUnique({
      where: { id: claims.id },
      select: { id: true, email: true, name: true, role: true },
    });

    if (!user) {
      res.clearCookie(AUTH_COOKIE_NAME, getClearCookieOptions());
      next(
        new AppError(
          'Your session is no longer valid. Please sign in again.',
          401,
          'UNAUTHORIZED'
        )
      );
      return;
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role as Role,
    };
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...allowedRoles: Role[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(new AppError('Insufficient permissions', 403, 'FORBIDDEN'));
      return;
    }

    next();
  };
}

export const requireAdmin: RequestHandler = requireRole(Role.ADMIN);
