import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const JSON_CONTENT_TYPE = /^application\/json\b/i;

function normalizeOrigin(value: string): string {
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return value.trim().replace(/\/+$/, '').toLowerCase();
  }
}

function getAllowedOrigins(): Set<string> {
  return new Set(
    env.ALLOWED_ORIGINS.split(',')
      .map(origin => origin.trim())
      .filter(Boolean)
      .map(normalizeOrigin)
  );
}

function getRequestOrigin(req: Request): string {
  return normalizeOrigin(`${req.protocol}://${req.get('host') ?? ''}`);
}

function hasRequestBody(req: Request): boolean {
  const transferEncoding = req.headers['transfer-encoding'];
  const contentLength = Number(req.headers['content-length'] ?? 0);

  return transferEncoding !== undefined || contentLength > 0;
}

/**
 * CSRF protection for state-mutating requests.
 *
 * Browsers always attach an Origin (or at least Referer) header on
 * cross-site state-mutating requests, so we require it to match an
 * allowed origin. Requests with no Origin/Referer are non-browser
 * clients (server-to-server, curl, tests) and cannot be CSRF victims.
 *
 * Additionally, form-encoded submissions are rejected: JSON-only bodies
 * cannot be produced by a cross-site HTML form without a CORS preflight.
 */
export function csrfProtection(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const originHeader = req.get('origin');
  const refererHeader = req.get('referer');
  const source = originHeader ?? refererHeader;

  if (source) {
    const allowedOrigins = getAllowedOrigins();
    const normalizedSource = normalizeOrigin(source);
    const isSameOrigin = normalizedSource === getRequestOrigin(req);

    if (!isSameOrigin && !allowedOrigins.has(normalizedSource)) {
      next(
        new AppError(
          'Request origin is not allowed',
          403,
          'CSRF_ORIGIN_REJECTED'
        )
      );
      return;
    }
  }

  if (hasRequestBody(req)) {
    const contentType = req.headers['content-type'] ?? '';

    if (!JSON_CONTENT_TYPE.test(contentType)) {
      next(
        new AppError(
          'Content-Type must be application/json',
          403,
          'CSRF_CONTENT_TYPE_REJECTED'
        )
      );
      return;
    }
  }

  next();
}
