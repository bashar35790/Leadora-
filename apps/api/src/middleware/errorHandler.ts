import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  public statusCode: number;
  public code?: string;
  public details?: unknown;

  constructor(
    message: string,
    statusCode = 400,
    code?: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

function isZodError(err: unknown): err is ZodError {
  return (
    err instanceof ZodError ||
    (err instanceof Error &&
      err.name === 'ZodError' &&
      typeof (err as ZodError).flatten === 'function')
  );
}

function isPrismaInitError(err: unknown): boolean {
  return (
    err instanceof Error && err.name === 'PrismaClientInitializationError'
  );
}

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) {
    return;
  }

  // 1. Zod Validation Errors
  if (isZodError(err)) {
    res.status(400).json({
      success: false,
      error: {
        message: 'Validation failed',
        code: 'VALIDATION_ERROR',
        details: err.flatten().fieldErrors,
      },
    });
    return;
  }

  // 2. Custom Application Errors
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        message: err.message,
        code: err.code || 'BAD_REQUEST',
        details: err.details,
      },
    });
    return;
  }

  // 3. Database Connectivity / Cold-Start Errors
  if (isPrismaInitError(err)) {
    console.error('[Database Connectivity Error]:', err.message);
    res.status(503).json({
      success: false,
      error: {
        message:
          'Database is temporarily unavailable or waking up. Please retry in a moment.',
        code: 'DATABASE_UNAVAILABLE',
      },
    });
    return;
  }

  // 4. Fallback Internal Server Errors
  console.error('[Unhandled API Error]:', err);
  const isProduction = process.env.NODE_ENV === 'production';

  res.status(500).json({
    success: false,
    error: {
      message: isProduction ? 'Internal Server Error' : err.message,
      code: 'INTERNAL_SERVER_ERROR',
      stack: isProduction ? undefined : err.stack,
    },
  });
}
