import crypto from 'node:crypto';
import type { CookieOptions, NextFunction, Request, Response } from 'express';
import { googleAuthSchema } from '@dokanmela/shared';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  AUTH_COOKIE_NAME,
  getAuthCookieOptions,
  signAuthToken,
} from '../services/auth.service.js';
import {
  exchangeCodeForTokens,
  fetchGoogleUserInfo,
  findOrCreateUserFromGoogle,
  generateAuthUrl,
} from '../services/google-auth.service.js';

const OAUTH_STATE_COOKIE = 'google_oauth_state';

function resolveFrontendOrigin(req: Request): string {
  const allowedOrigins = env.ALLOWED_ORIGINS.split(',')
    .map(origin => origin.trim())
    .filter(Boolean);

  if (env.FRONTEND_URL) {
    return env.FRONTEND_URL.replace(/\/+$/, '');
  }

  const requestOrigin = req.get('origin')?.trim();
  if (requestOrigin && allowedOrigins.includes(requestOrigin)) {
    return requestOrigin;
  }

  const webOrigin = allowedOrigins.find(
    origin => !origin.includes(`:${env.API_PORT}`)
  );
  return webOrigin || allowedOrigins[0] || 'http://localhost:3000';
}

function resolveCallbackRedirectUri(req: Request, requested?: string): string {
  const defaultUri = `${resolveFrontendOrigin(req)}/auth/google/callback`;
  if (!requested) {
    return defaultUri;
  }

  try {
    const parsed = new URL(requested);
    const allowedOrigins = new Set(
      [
        ...env.ALLOWED_ORIGINS.split(',').map(o => o.trim()),
        env.FRONTEND_URL?.replace(/\/+$/, ''),
      ].filter((value): value is string => Boolean(value))
    );

    if (
      allowedOrigins.has(parsed.origin) &&
      parsed.pathname === '/auth/google/callback'
    ) {
      return `${parsed.origin}${parsed.pathname}`;
    }
  } catch {
    // Fall back to default origin below
  }

  throw new AppError(
    'Invalid Google OAuth redirect URI',
    400,
    'INVALID_REDIRECT_URI'
  );
}

function getOAuthStateCookieBaseOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/',
    ...(env.NODE_ENV === 'development' ? { domain: 'localhost' } : {}),
  };
}

function getOAuthStateCookieOptions(): CookieOptions {
  return {
    ...getOAuthStateCookieBaseOptions(),
    maxAge: 10 * 60 * 1000,
  };
}

export async function googleLoginInit(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const requestedRedirectUri =
      typeof req.query.redirectUri === 'string'
        ? req.query.redirectUri
        : undefined;
    const redirectUri = resolveCallbackRedirectUri(req, requestedRedirectUri);
    const state = crypto.randomBytes(32).toString('hex');
    const authUrl = generateAuthUrl(redirectUri, state);

    res.cookie(OAUTH_STATE_COOKIE, state, getOAuthStateCookieOptions());

    res.status(200).json({
      success: true,
      data: { authUrl, state },
    });
  } catch (error) {
    next(error);
  }
}

export async function googleLoginCallback(
  req: Request,
  res: Response
): Promise<void> {
  const frontendOrigin = resolveFrontendOrigin(req);

  try {
    const stateCookie = req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined;
    const stateQuery =
      typeof req.query.state === 'string' ? req.query.state : undefined;

    if (!stateCookie || !stateQuery || stateCookie !== stateQuery) {
      throw new AppError('Invalid OAuth state', 400, 'INVALID_OAUTH_STATE');
    }

    res.clearCookie(OAUTH_STATE_COOKIE, getOAuthStateCookieBaseOptions());

    const code =
      typeof req.query.code === 'string' ? req.query.code : undefined;
    if (!code) {
      throw new AppError(
        'Authorization code not provided',
        400,
        'MISSING_AUTH_CODE'
      );
    }

    const redirectUri = `${frontendOrigin}/auth/google/callback`;
    const { accessToken } = await exchangeCodeForTokens(code, redirectUri);
    const googleUser = await fetchGoogleUserInfo(accessToken, redirectUri);

    if (!googleUser.email_verified) {
      throw new AppError(
        'Email not verified with Google',
        400,
        'EMAIL_NOT_VERIFIED'
      );
    }

    const user = await findOrCreateUserFromGoogle(googleUser);
    const token = signAuthToken(user);
    res.cookie(AUTH_COOKIE_NAME, token, getAuthCookieOptions());

    res.redirect(`${frontendOrigin}/dashboard`);
  } catch (error) {
    const errorMessage =
      error instanceof AppError ? error.message : 'Google login failed';
    res.redirect(
      `${frontendOrigin}/login?error=${encodeURIComponent(errorMessage)}`
    );
  }
}

export async function googleAuthExchange(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { code, redirectUri, state } = googleAuthSchema.parse(req.body);
    const validatedRedirectUri = resolveCallbackRedirectUri(req, redirectUri);
    const stateCookie = req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined;

    if (stateCookie && state && stateCookie !== state) {
      throw new AppError('Invalid OAuth state', 400, 'INVALID_OAUTH_STATE');
    }

    res.clearCookie(OAUTH_STATE_COOKIE, getOAuthStateCookieBaseOptions());

    const { accessToken } = await exchangeCodeForTokens(
      code,
      validatedRedirectUri
    );
    const googleUser = await fetchGoogleUserInfo(
      accessToken,
      validatedRedirectUri
    );

    if (!googleUser.email_verified) {
      throw new AppError(
        'Email not verified with Google',
        400,
        'EMAIL_NOT_VERIFIED'
      );
    }

    const user = await findOrCreateUserFromGoogle(googleUser);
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
