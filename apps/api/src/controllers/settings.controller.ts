import { Request, Response, NextFunction } from 'express';
import net from 'node:net';
import {
  GoogleSheetsClientService,
  GoogleSheetsConfigurationError,
  SheetsExportService,
} from '@dokanmela/core';
import { prisma, Prisma } from '@dokanmela/db';
import {
  testSheetsConnectionSchema,
  updateAppSettingsSchema,
} from '@dokanmela/shared';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';

const OUTREACH_LANGUAGE_KEY = 'outreachLanguage';
const SHEETS_CONFIG_KEY = 'sheetsConfig';

const DEFAULT_OUTREACH_LANGUAGE = 'bn' as const;
const DEFAULT_SHEETS_CONFIG = {
  spreadsheetId: '',
  defaultSheetName: 'Leads',
};

interface SheetsConfig {
  spreadsheetId: string;
  defaultSheetName: string;
}

interface AppSettings {
  outreachLanguage: 'bn' | 'en';
  sheetsConfig: SheetsConfig;
}

type ProviderStatus = 'mock' | 'configured' | 'not_configured';
type ConnectionStatus = 'connected' | 'disconnected';

interface ConnectionCheck {
  status: ConnectionStatus;
  latencyMs: number | null;
}

function normalizeOutreachLanguage(value: unknown): 'bn' | 'en' {
  return value === 'en' ? 'en' : DEFAULT_OUTREACH_LANGUAGE;
}

function normalizeSheetsConfig(value: unknown): SheetsConfig {
  const raw =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};

  return {
    spreadsheetId:
      typeof raw.spreadsheetId === 'string' ? raw.spreadsheetId : '',
    defaultSheetName:
      typeof raw.defaultSheetName === 'string' &&
      raw.defaultSheetName.length > 0
        ? raw.defaultSheetName
        : DEFAULT_SHEETS_CONFIG.defaultSheetName,
  };
}

async function loadAppSettings(): Promise<AppSettings> {
  const settings = await prisma.appSetting.findMany({
    where: { key: { in: [OUTREACH_LANGUAGE_KEY, SHEETS_CONFIG_KEY] } },
  });

  const values = new Map(settings.map(setting => [setting.key, setting.value]));

  return {
    outreachLanguage: normalizeOutreachLanguage(
      values.get(OUTREACH_LANGUAGE_KEY)
    ),
    sheetsConfig: normalizeSheetsConfig(values.get(SHEETS_CONFIG_KEY)),
  };
}

function providerStatus(configured: boolean): ProviderStatus {
  if (env.USE_MOCK_PROVIDERS) {
    return 'mock';
  }

  return configured ? 'configured' : 'not_configured';
}

async function checkDatabase(): Promise<ConnectionCheck> {
  const startedAt = Date.now();

  try {
    await prisma.$queryRaw`SELECT 1`;
    return { status: 'connected', latencyMs: Date.now() - startedAt };
  } catch {
    return { status: 'disconnected', latencyMs: null };
  }
}

function checkRedis(): Promise<ConnectionCheck> {
  let host: string;
  let port: number;

  try {
    const url = new URL(env.REDIS_URL);
    host = url.hostname || 'localhost';
    port = Number(url.port) || 6379;
  } catch {
    return Promise.resolve({ status: 'disconnected', latencyMs: null });
  }

  return new Promise(resolve => {
    const startedAt = Date.now();
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (
      status: ConnectionStatus,
      latencyMs: number | null
    ): void => {
      if (settled) {
        return;
      }

      settled = true;
      socket.destroy();
      resolve({ status, latencyMs });
    };

    socket.setTimeout(750);
    socket.once('connect', () => finish('connected', Date.now() - startedAt));
    socket.once('timeout', () => finish('disconnected', null));
    socket.once('error', () => finish('disconnected', null));
  });
}

function createSheetsServiceFromEnv(): SheetsExportService {
  const client = new GoogleSheetsClientService({ env: process.env });
  return new SheetsExportService({
    client,
    env: process.env,
    useMock: env.USE_MOCK_PROVIDERS,
  });
}

export async function getSettingsStatus(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const [database, redis] = await Promise.all([
      checkDatabase(),
      checkRedis(),
    ]);

    const providers = {
      gemini: providerStatus(Boolean(env.GEMINI_API_KEY)),
      grok: providerStatus(
        Boolean(env.XAI_API_KEY && env.XAI_MODEL && env.XAI_BASE_URL)
      ),
      openAiCompat: providerStatus(
        Boolean(
          env.OPENAI_COMPAT_NAME &&
          env.OPENAI_COMPAT_BASE_URL &&
          env.OPENAI_COMPAT_API_KEY &&
          env.OPENAI_COMPAT_MODEL
        )
      ),
      braveSearch: providerStatus(Boolean(env.BRAVE_SEARCH_API_KEY)),
      googlePlaces: providerStatus(Boolean(env.GOOGLE_PLACES_API_KEY)),
      googleSheets: providerStatus(
        Boolean(env.GOOGLE_SHEETS_CLIENT_EMAIL && env.GOOGLE_SHEETS_PRIVATE_KEY)
      ),
    };

    res.status(200).json({
      success: true,
      data: {
        database,
        redis,
        providers,
        mockMode: env.USE_MOCK_PROVIDERS,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getAppSettings(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const settings = await loadAppSettings();

    res.status(200).json({ success: true, data: settings });
  } catch (error) {
    next(error);
  }
}

export async function updateAppSettings(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = updateAppSettingsSchema.parse(req.body ?? {});
    const hasUpdates =
      input.outreachLanguage !== undefined ||
      input.sheetsSpreadsheetId !== undefined ||
      input.sheetsDefaultSheetName !== undefined;

    if (!hasUpdates) {
      next(
        new AppError('At least one setting must be provided', 400, 'NO_UPDATES')
      );
      return;
    }

    const updatedById = req.user?.id;

    if (input.outreachLanguage !== undefined) {
      await prisma.appSetting.upsert({
        where: { key: OUTREACH_LANGUAGE_KEY },
        update: { value: input.outreachLanguage, updatedById },
        create: {
          key: OUTREACH_LANGUAGE_KEY,
          value: input.outreachLanguage,
          updatedById,
        },
      });
    }

    if (
      input.sheetsSpreadsheetId !== undefined ||
      input.sheetsDefaultSheetName !== undefined
    ) {
      const current = await loadAppSettings();
      const nextSheetsConfig: Prisma.InputJsonObject = {
        spreadsheetId:
          input.sheetsSpreadsheetId !== undefined
            ? input.sheetsSpreadsheetId
            : current.sheetsConfig.spreadsheetId,
        defaultSheetName:
          input.sheetsDefaultSheetName !== undefined
            ? input.sheetsDefaultSheetName
            : current.sheetsConfig.defaultSheetName,
      };

      await prisma.appSetting.upsert({
        where: { key: SHEETS_CONFIG_KEY },
        update: { value: nextSheetsConfig, updatedById },
        create: {
          key: SHEETS_CONFIG_KEY,
          value: nextSheetsConfig,
          updatedById,
        },
      });
    }

    const settings = await loadAppSettings();

    res.status(200).json({ success: true, data: settings });
  } catch (error) {
    next(error);
  }
}

export async function testSheetsConnection(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const stored = await loadAppSettings();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const providedSpreadsheetId =
      typeof body.spreadsheetId === 'string' ? body.spreadsheetId.trim() : '';
    const providedSheetName =
      typeof body.sheetName === 'string' ? body.sheetName.trim() : '';

    const input = testSheetsConnectionSchema.parse({
      spreadsheetId:
        providedSpreadsheetId ||
        stored.sheetsConfig.spreadsheetId ||
        env.GOOGLE_SHEETS_SPREADSHEET_ID,
      sheetName: providedSheetName || stored.sheetsConfig.defaultSheetName,
    });

    if (env.USE_MOCK_PROVIDERS) {
      res.status(200).json({
        success: true,
        data: {
          connected: true,
          mock: true,
          spreadsheetId: input.spreadsheetId,
          sheetName: input.sheetName ?? stored.sheetsConfig.defaultSheetName,
          message:
            'Mock provider mode enabled; spreadsheet connectivity simulated.',
        },
      });
      return;
    }

    if (!env.GOOGLE_SHEETS_CLIENT_EMAIL || !env.GOOGLE_SHEETS_PRIVATE_KEY) {
      next(
        new AppError(
          'Google Sheets service account credentials are not configured',
          400,
          'SHEETS_NOT_CONFIGURED'
        )
      );
      return;
    }

    try {
      const sheetsService = createSheetsServiceFromEnv();
      const result = await sheetsService.testConnection({
        spreadsheetId: input.spreadsheetId,
        sheetName: input.sheetName ?? undefined,
      });

      res.status(200).json({
        success: true,
        data: {
          connected: result.connected,
          mock: result.mock,
          spreadsheetId: result.spreadsheetId,
          sheetName: result.sheetName ?? null,
          title: result.title ?? null,
          message: result.message ?? undefined,
        },
      });
    } catch (error) {
      if (error instanceof GoogleSheetsConfigurationError) {
        next(
          new AppError(
            'Google Sheets service account credentials are not configured',
            400,
            'SHEETS_NOT_CONFIGURED'
          )
        );
        return;
      }

      next(
        new AppError(
          `Failed to connect to Google Spreadsheet: ${
            (error as Error).message
          }`,
          502,
          'SHEETS_CONNECTION_FAILED'
        )
      );
    }
  } catch (error) {
    next(error);
  }
}
