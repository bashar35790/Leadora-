import { google, type Auth, type sheets_v4 } from 'googleapis';
import { z } from 'zod';
import { parseUseMockProviders } from '../provider.factory.js';

export const GOOGLE_SHEETS_SPREADSHEETS_SCOPE =
  'https://www.googleapis.com/auth/spreadsheets';

export const GOOGLE_SHEETS_CLIENT_EMAIL_ENV = 'GOOGLE_SHEETS_CLIENT_EMAIL';
export const GOOGLE_SHEETS_PRIVATE_KEY_ENV = 'GOOGLE_SHEETS_PRIVATE_KEY';
export const GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON_ENV =
  'GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON';
export const GOOGLE_SHEETS_SPREADSHEET_ID_ENV = 'GOOGLE_SHEETS_SPREADSHEET_ID';

const PEM_HEADER_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const PEM_FOOTER_PATTERN = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

const emailSchema = z.string().trim().email();

const serviceAccountJsonSchema = z.object({
  type: z.literal('service_account').optional(),
  project_id: z.string().trim().min(1).optional(),
  client_email: emailSchema,
  private_key: z.string().min(1),
});

export class GoogleSheetsConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GoogleSheetsConfigurationError';
  }
}

export interface GoogleSheetsServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
  projectId?: string;
}

export interface ResolveGoogleSheetsCredentialsOptions {
  env?: NodeJS.ProcessEnv;
  serviceAccountJson?: string;
  clientEmail?: string;
  privateKey?: string;
  allowMissing?: boolean;
}

export interface GoogleSheetsAuthParams {
  email: string;
  key: string;
  scopes: string[];
}

export interface GoogleSheetsClientOptions {
  env?: NodeJS.ProcessEnv;
  serviceAccountJson?: string;
  clientEmail?: string;
  privateKey?: string;
  scopes?: readonly string[];
  /** Injected for unit tests; defaults to `google.auth.JWT`. */
  authFactory?: (params: GoogleSheetsAuthParams) => Auth.JWT;
  /** Injected for unit tests; defaults to `google.sheets({ version: 'v4', auth })`. */
  sdkFactory?: (auth: Auth.JWT) => sheets_v4.Sheets;
}

function stripSurroundingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Normalizes a PEM private key from env/JSON without ever reflecting secret
 * bytes in thrown error messages.
 */
export function normalizeServiceAccountPrivateKey(rawKey: string): string {
  const normalized = stripSurroundingQuotes(rawKey)
    .replace(/\\n/g, '\n')
    .replace(/\r\n/g, '\n')
    .trim();

  if (
    !normalized ||
    !PEM_HEADER_PATTERN.test(normalized) ||
    !PEM_FOOTER_PATTERN.test(normalized)
  ) {
    throw new GoogleSheetsConfigurationError(
      'Google Sheets private key is malformed. Expected a PEM-encoded service account private key.'
    );
  }

  return normalized;
}

function validateClientEmail(rawEmail: string): string {
  const parsed = emailSchema.safeParse(stripSurroundingQuotes(rawEmail));
  if (!parsed.success) {
    throw new GoogleSheetsConfigurationError(
      `${GOOGLE_SHEETS_CLIENT_EMAIL_ENV} must be a valid service account email address.`
    );
  }
  return parsed.data;
}

/**
 * Parses a Service Account JSON credential payload safely without leaking raw
 * key material or JSON contents in error messages.
 */
export function parseServiceAccountJson(
  rawJson: string
): GoogleSheetsServiceAccountCredentials {
  const trimmed = stripSurroundingQuotes(rawJson);
  if (!trimmed) {
    throw new GoogleSheetsConfigurationError(
      'Google Sheets service account JSON cannot be empty.'
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(trimmed);
  } catch {
    throw new GoogleSheetsConfigurationError(
      'Google Sheets service account JSON is invalid JSON.'
    );
  }

  const parsed = serviceAccountJsonSchema.safeParse(parsedJson);
  if (!parsed.success) {
    throw new GoogleSheetsConfigurationError(
      'Google Sheets service account JSON is missing a valid client_email or private_key.'
    );
  }

  const privateKey = normalizeServiceAccountPrivateKey(parsed.data.private_key);
  return {
    clientEmail: parsed.data.client_email,
    privateKey,
    ...(parsed.data.project_id ? { projectId: parsed.data.project_id } : {}),
  };
}

/**
 * Resolves Google Sheets service account credentials from explicit options or
 * environment variables (`GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON` or
 * `GOOGLE_SHEETS_CLIENT_EMAIL` + `GOOGLE_SHEETS_PRIVATE_KEY`).
 */
export function resolveGoogleSheetsCredentials(
  options: ResolveGoogleSheetsCredentialsOptions = {}
): GoogleSheetsServiceAccountCredentials | null {
  const env = options.env ?? process.env;

  if (options.serviceAccountJson !== undefined) {
    const raw = options.serviceAccountJson.trim();
    if (raw) {
      return parseServiceAccountJson(raw);
    }
  }

  if (options.clientEmail !== undefined || options.privateKey !== undefined) {
    const email = (options.clientEmail ?? '').trim();
    const key = (options.privateKey ?? '').trim();

    if (!email || !key) {
      throw new GoogleSheetsConfigurationError(
        'Both clientEmail and privateKey are required when configuring Google Sheets credentials directly.'
      );
    }

    return {
      clientEmail: validateClientEmail(email),
      privateKey: normalizeServiceAccountPrivateKey(key),
    };
  }

  const envJson = (env[GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON_ENV] ?? '').trim();
  if (envJson) {
    return parseServiceAccountJson(envJson);
  }

  const envEmail = (env[GOOGLE_SHEETS_CLIENT_EMAIL_ENV] ?? '').trim();
  const envKey = (env[GOOGLE_SHEETS_PRIVATE_KEY_ENV] ?? '').trim();

  if (envEmail && envKey) {
    return {
      clientEmail: validateClientEmail(envEmail),
      privateKey: normalizeServiceAccountPrivateKey(envKey),
    };
  }

  if (envEmail && !envKey) {
    throw new GoogleSheetsConfigurationError(
      `${GOOGLE_SHEETS_PRIVATE_KEY_ENV} is required when ${GOOGLE_SHEETS_CLIENT_EMAIL_ENV} is set.`
    );
  }

  if (!envEmail && envKey) {
    throw new GoogleSheetsConfigurationError(
      `${GOOGLE_SHEETS_CLIENT_EMAIL_ENV} is required when ${GOOGLE_SHEETS_PRIVATE_KEY_ENV} is set.`
    );
  }

  if (options.allowMissing) {
    return null;
  }

  throw new GoogleSheetsConfigurationError(
    `Google Sheets credentials are not configured. Set ${GOOGLE_SHEETS_CLIENT_EMAIL_ENV} and ${GOOGLE_SHEETS_PRIVATE_KEY_ENV}, or ${GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON_ENV}.`
  );
}

const credentialResolverStore = new WeakMap<
  GoogleSheetsClientService,
  (allowMissing: boolean) => GoogleSheetsServiceAccountCredentials | null
>();

/**
 * Authenticated Google Sheets API v4 client wrapper using Service Account JWT
 * credentials. Private key material is kept out of instance properties and
 * never serialized or reflected in errors.
 */
export class GoogleSheetsClientService {
  private readonly env: NodeJS.ProcessEnv;
  private readonly scopes: string[];
  private readonly authFactory: (params: GoogleSheetsAuthParams) => Auth.JWT;
  private readonly sdkFactory: (auth: Auth.JWT) => sheets_v4.Sheets;
  private readonly resolvedClientEmail: string | null;
  private readonly configured: boolean;
  private sdk: sheets_v4.Sheets | undefined;

  constructor(options: GoogleSheetsClientOptions = {}) {
    this.env = options.env ?? process.env;
    this.scopes = options.scopes
      ? [...options.scopes]
      : [GOOGLE_SHEETS_SPREADSHEETS_SCOPE];
    this.authFactory =
      options.authFactory ??
      (({ email, key, scopes }) => new google.auth.JWT({ email, key, scopes }));
    this.sdkFactory =
      options.sdkFactory ?? (auth => google.sheets({ version: 'v4', auth }));

    const resolveCreds = (
      allowMissing: boolean
    ): GoogleSheetsServiceAccountCredentials | null =>
      resolveGoogleSheetsCredentials({
        env: this.env,
        serviceAccountJson: options.serviceAccountJson,
        clientEmail: options.clientEmail,
        privateKey: options.privateKey,
        allowMissing,
      });

    credentialResolverStore.set(this, resolveCreds);

    // Validate malformed credentials eagerly while allowing unconfigured
    // instances in mock or setup modes.
    const initial = resolveCreds(true);
    this.resolvedClientEmail = initial?.clientEmail ?? null;
    this.configured = initial !== null;
  }

  get clientEmail(): string | null {
    return this.resolvedClientEmail;
  }

  get hasCredentials(): boolean {
    return this.configured;
  }

  get mockMode(): boolean {
    return parseUseMockProviders(this.env.USE_MOCK_PROVIDERS);
  }

  get spreadsheetId(): string | null {
    const id = (this.env[GOOGLE_SHEETS_SPREADSHEET_ID_ENV] ?? '').trim();
    return id || null;
  }

  getClient(): sheets_v4.Sheets {
    if (this.sdk) {
      return this.sdk;
    }

    const resolveCreds = credentialResolverStore.get(this);
    const credentials = resolveCreds ? resolveCreds(false) : null;

    if (!credentials) {
      throw new GoogleSheetsConfigurationError(
        'Google Sheets credentials are not configured.'
      );
    }

    const auth = this.authFactory({
      email: credentials.clientEmail,
      key: credentials.privateKey,
      scopes: this.scopes,
    });

    this.sdk = this.sdkFactory(auth);
    return this.sdk;
  }

  toJSON(): Record<string, unknown> {
    return {
      clientEmail: this.resolvedClientEmail,
      hasCredentials: this.configured,
      mockMode: this.mockMode,
      scopes: this.scopes,
    };
  }

  [Symbol.for('nodejs.util.inspect.custom')](): Record<string, unknown> {
    return this.toJSON();
  }
}

export function createGoogleSheetsClient(
  options: GoogleSheetsClientOptions = {}
): sheets_v4.Sheets {
  return new GoogleSheetsClientService(options).getClient();
}

let sharedSheetsClient: GoogleSheetsClientService | undefined;

export function getSharedGoogleSheetsClient(): GoogleSheetsClientService {
  if (!sharedSheetsClient) {
    sharedSheetsClient = new GoogleSheetsClientService();
  }
  return sharedSheetsClient;
}
