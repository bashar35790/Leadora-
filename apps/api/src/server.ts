import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { cacheService } from '@dokanmela/core';
import { prisma } from '@dokanmela/db';
import { env, effectivePort } from './config/env.js';
import { closeApiQueues } from './queues/index.js';
import { closeRateLimiterRedis } from './middleware/rateLimiter.js';
import { csrfProtection } from './middleware/csrf.js';
import { errorHandler } from './middleware/errorHandler.js';
import { securityHeaders } from './middleware/security.js';
import { authRouter } from './routes/auth.routes.js';
import { userRouter } from './routes/user.routes.js';
import { exportRouter } from './routes/export.routes.js';
import { leadRouter } from './routes/lead.routes.js';
import { analyticsRouter } from './routes/analytics.routes.js';
import { settingsRouter } from './routes/settings.routes.js';
import { discoveryRouter } from './routes/discovery.routes.js';
import { googleAuthRouter } from './routes/google-auth.routes.js';

export function createApp(): Express {
  const app = express();

  // Security Headers (helmet + custom policies)
  app.use(helmet());
  app.use(securityHeaders());

  // CSRF / Origin Verification (runs before CORS so forged origins get 403)
  app.use(csrfProtection);

  // CORS Configuration
  const allowedOrigins = env.ALLOWED_ORIGINS.split(',').map(o => o.trim());
  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow requests with no origin (like mobile apps, curl, or same-origin server-to-server)
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Origin ${origin} not allowed by CORS`));
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'Origin', 'Accept'],
    })
  );

  // Body and Cookie Parsers
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(cookieParser());

  // API v1 Routes
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/auth/google', googleAuthRouter);
  app.use('/api/v1/users', userRouter);
  app.use('/api/v1/leads/export', exportRouter);
  app.use('/api/v1/leads', leadRouter);
  app.use('/api/v1/discovery', discoveryRouter);
  app.use('/api/v1/analytics', analyticsRouter);
  app.use('/api/v1/settings', settingsRouter);

  // Health Check Endpoint
  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      service: 'dokanmela-api',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      environment: env.NODE_ENV,
    });
  });

  // Base API v1 ping
  app.get('/api/v1', (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      version: 'v1',
      service: 'DokanMela Lead Finder API',
    });
  });

  // Centralized Error Handler
  app.use(errorHandler);

  return app;
}

export const app = createApp();

// Start server when executed directly
if (
  process.argv[1]?.endsWith('server.ts') ||
  process.argv[1]?.endsWith('server.js')
) {
  void cacheService.connect(env.REDIS_URL);

  const server = app.listen(effectivePort, () => {
    console.log(`[DokanMela API] Server running on port ${effectivePort}`);
    console.log(`[DokanMela API] Environment: ${env.NODE_ENV}`);
    console.log(
      `[DokanMela API] Health: http://localhost:${effectivePort}/health`
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`[DokanMela API] Received ${signal}, shutting down...`);
    server.close();
    await Promise.allSettled([
      closeApiQueues(),
      closeRateLimiterRedis(),
      cacheService.disconnect(),
      prisma.$disconnect(),
    ]);
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}
