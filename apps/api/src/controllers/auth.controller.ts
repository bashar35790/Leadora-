import { Request, Response, NextFunction } from 'express';
import { loginSchema } from '@dokanmela/shared';
import { AppError } from '../middleware/errorHandler.js';
import {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  getClearCookieOptions,
  signAuthToken,
  validateCredentials,
} from '../services/auth.service.js';

export async function login(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { email, password } = loginSchema.parse(req.body);

    const user = await validateCredentials(email, password);

    if (!user) {
      throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
    }

    const token = signAuthToken(user);
    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    res.status(200).json({
      success: true,
      data: { user },
    });
  } catch (error) {
    next(error);
  }
}

export function logout(_req: Request, res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, getClearCookieOptions());

  res.status(200).json({
    success: true,
    data: { message: 'Logged out successfully' },
  });
}

export function me(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
    return;
  }

  res.status(200).json({
    success: true,
    data: { user: req.user },
  });
}
