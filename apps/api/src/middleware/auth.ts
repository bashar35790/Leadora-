import { Request, RequestHandler, Response, NextFunction } from 'express';
import { Role } from '@dokanmela/shared';
import { AUTH_COOKIE_NAME, verifyAuthToken } from '../services/auth.service.js';
import { AppError } from './errorHandler.js';

export function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const token: unknown = req.cookies?.[AUTH_COOKIE_NAME];

  if (typeof token !== 'string' || token.length === 0) {
    next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    return;
  }

  const user = verifyAuthToken(token);

  if (!user) {
    next(new AppError('Invalid or expired session', 401, 'UNAUTHORIZED'));
    return;
  }

  req.user = user;
  next();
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
