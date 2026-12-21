import path from 'path';
import dotenv from 'dotenv';
import { z } from 'zod';

// Load .env from apps/api and root workspace
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  API_PORT: z.coerce.number().int().default(5000),
  PORT: z.coerce.number().int().optional(),
  DATABASE_URL: z
    .string({ required_error: 'DATABASE_URL is required' })
    .min(1, 'DATABASE_URL cannot be empty'),
  TEST_DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_SECRET: z
    .string({ required_error: 'JWT_SECRET is required' })
    .min(16, 'JWT_SECRET must be at least 16 characters long'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  AI_PROVIDER_ORDER: z.string().default('gemini,grok'),
  AI_PROVIDER_COOLDOWN_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(3600),
  AI_CALL_DELAY_MS: z.coerce.number().int().nonnegative().default(1000),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_DAILY_LIMIT: z.string().optional(),
  XAI_API_KEY: z.string().optional(),
  XAI_MODEL: z.string().optional(),
  XAI_BASE_URL: z.string().default('https://api.x.ai/v1'),
  GROK_DAILY_LIMIT: z.string().optional(),
  OPENAI_COMPAT_NAME: z.string().optional(),
  OPENAI_COMPAT_BASE_URL: z.string().optional(),
  OPENAI_COMPAT_API_KEY: z.string().optional(),
  OPENAI_COMPAT_MODEL: z.string().optional(),
  BRAVE_SEARCH_API_KEY: z.string().optional(),
  BRAVE_DAILY_LIMIT: z.string().optional(),
  GOOGLE_PLACES_API_KEY: z.string().optional(),
  PLACES_DAILY_LIMIT: z.string().optional(),
  OSM_OVERPASS_URL: z.string().optional(),
  OSM_DAILY_LIMIT: z.string().optional(),
  GOOGLE_SHEETS_CLIENT_EMAIL: z.string().optional(),
  GOOGLE_SHEETS_PRIVATE_KEY: z.string().optional(),
  GOOGLE_SHEETS_SPREADSHEET_ID: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  FRONTEND_URL: z.string().url().optional(),
  USE_MOCK_PROVIDERS: z
    .union([z.boolean(), z.string()])
    .transform(val => val === true || val === 'true')
    .default(true),
  ENABLE_BROWSER_INSPECTION: z
    .union([z.boolean(), z.string()])
    .transform(val => val === true || val === 'true')
    .default(false),
  ALLOWED_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://localhost:5000'),
});

export type Env = z.infer<typeof envSchema>;

export const env: Env = envSchema.parse(process.env);
export const effectivePort = env.PORT || env.API_PORT;
