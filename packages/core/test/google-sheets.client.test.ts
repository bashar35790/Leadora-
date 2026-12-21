import util from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import type { Auth, sheets_v4 } from 'googleapis';
import {
  GOOGLE_SHEETS_SPREADSHEETS_SCOPE,
  GoogleSheetsClientService,
  GoogleSheetsConfigurationError,
  createGoogleSheetsClient,
  normalizeServiceAccountPrivateKey,
  parseServiceAccountJson,
  resolveGoogleSheetsCredentials,
} from '../src/providers/sheets/google-sheets.client.js';

const TEST_EMAIL = 'dokanmela-sheets@example.iam.gserviceaccount.com';
const TEST_PEM_RAW =
  '-----BEGIN PRIVATE KEY-----\\nSYNTHETIC_TEST_KEY_PAYLOAD\\n-----END PRIVATE KEY-----\\n';
const TEST_PEM_NORMALIZED =
  '-----BEGIN PRIVATE KEY-----\nSYNTHETIC_TEST_KEY_PAYLOAD\n-----END PRIVATE KEY-----';

function makeServiceAccountJson(
  overrides: Record<string, unknown> = {}
): string {
  return JSON.stringify({
    type: 'service_account',
    project_id: 'dokanmela-test-project',
    client_email: TEST_EMAIL,
    private_key: TEST_PEM_NORMALIZED,
    ...overrides,
  });
}

describe('Google Sheets credential resolution and validation', () => {
  it('normalizes escaped newlines and surrounding quotes in PEM private keys', () => {
    const normalized = normalizeServiceAccountPrivateKey(`"${TEST_PEM_RAW}"`);
    expect(normalized).toBe(TEST_PEM_NORMALIZED);
  });

  it('rejects malformed private keys without leaking secret content', () => {
    const secretFragment = 'TOP_SECRET_INVALID_KEY_BYTES_12345';

    expect(() => normalizeServiceAccountPrivateKey(secretFragment)).toThrow(
      GoogleSheetsConfigurationError
    );

    try {
      normalizeServiceAccountPrivateKey(secretFragment);
    } catch (error) {
      expect(error).toBeInstanceOf(GoogleSheetsConfigurationError);
      expect((error as Error).message).not.toContain(secretFragment);
    }
  });

  it('parses valid service account JSON cleanly', () => {
    const creds = parseServiceAccountJson(makeServiceAccountJson());

    expect(creds).toEqual({
      clientEmail: TEST_EMAIL,
      privateKey: TEST_PEM_NORMALIZED,
      projectId: 'dokanmela-test-project',
    });
  });

  it('handles invalid service account JSON gracefully without exposing input', () => {
    const secretPayload = '{invalid-json-with-secret-SECRET_TOKEN_XYZ';

    for (const badJson of [
      '',
      '   ',
      secretPayload,
      JSON.stringify({
        client_email: 'not-an-email',
        private_key: TEST_PEM_NORMALIZED,
      }),
      JSON.stringify({ client_email: TEST_EMAIL, private_key: 'not-a-pem' }),
      JSON.stringify({ project_id: 'only-project' }),
    ]) {
      expect(() => parseServiceAccountJson(badJson)).toThrow(
        GoogleSheetsConfigurationError
      );
    }

    try {
      parseServiceAccountJson(secretPayload);
    } catch (error) {
      expect((error as Error).message).not.toContain('SECRET_TOKEN_XYZ');
    }
  });

  it('resolves credentials from env vars and rejects partial configuration', () => {
    const resolved = resolveGoogleSheetsCredentials({
      env: {
        GOOGLE_SHEETS_CLIENT_EMAIL: TEST_EMAIL,
        GOOGLE_SHEETS_PRIVATE_KEY: TEST_PEM_RAW,
      },
    });

    expect(resolved).toEqual({
      clientEmail: TEST_EMAIL,
      privateKey: TEST_PEM_NORMALIZED,
    });

    expect(() =>
      resolveGoogleSheetsCredentials({
        env: { GOOGLE_SHEETS_CLIENT_EMAIL: TEST_EMAIL },
      })
    ).toThrow(GoogleSheetsConfigurationError);

    expect(() =>
      resolveGoogleSheetsCredentials({
        env: { GOOGLE_SHEETS_PRIVATE_KEY: TEST_PEM_RAW },
      })
    ).toThrow(GoogleSheetsConfigurationError);

    expect(
      resolveGoogleSheetsCredentials({ env: {}, allowMissing: true })
    ).toBeNull();
  });
});

describe('GoogleSheetsClientService', () => {
  it('initializes authenticated sheets_v4 client lazily and caches SDK instance', () => {
    const fakeAuth = { tag: 'jwt-auth' } as unknown as Auth.JWT;
    const fakeSheets = { spreadsheets: {} } as unknown as sheets_v4.Sheets;
    const authFactory = vi.fn(() => fakeAuth);
    const sdkFactory = vi.fn(() => fakeSheets);

    const client = new GoogleSheetsClientService({
      env: {
        GOOGLE_SHEETS_CLIENT_EMAIL: TEST_EMAIL,
        GOOGLE_SHEETS_PRIVATE_KEY: TEST_PEM_RAW,
        GOOGLE_SHEETS_SPREADSHEET_ID: 'sheet-123',
        USE_MOCK_PROVIDERS: 'false',
      },
      authFactory,
      sdkFactory,
    });

    expect(client.hasCredentials).toBe(true);
    expect(client.clientEmail).toBe(TEST_EMAIL);
    expect(client.spreadsheetId).toBe('sheet-123');
    expect(client.mockMode).toBe(false);
    expect(authFactory).not.toHaveBeenCalled();

    const first = client.getClient();
    const second = client.getClient();

    expect(first).toBe(fakeSheets);
    expect(second).toBe(first);
    expect(authFactory).toHaveBeenCalledTimes(1);
    expect(authFactory).toHaveBeenCalledWith({
      email: TEST_EMAIL,
      key: TEST_PEM_NORMALIZED,
      scopes: [GOOGLE_SHEETS_SPREADSHEETS_SCOPE],
    });
    expect(sdkFactory).toHaveBeenCalledTimes(1);
    expect(sdkFactory).toHaveBeenCalledWith(fakeAuth);
  });

  it('initializes real googleapis sheets_v4 client from service account JSON', () => {
    const sdk = createGoogleSheetsClient({
      env: {
        GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON: makeServiceAccountJson(),
      },
    });

    expect(sdk).toBeDefined();
    expect(typeof sdk.spreadsheets?.get).toBe('function');
    expect(typeof sdk.spreadsheets?.values?.append).toBe('function');
  });

  it('never exposes private keys via JSON serialization, Object.keys, or util.inspect', () => {
    const client = new GoogleSheetsClientService({
      env: {
        GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON: makeServiceAccountJson(),
      },
    });

    const jsonText = JSON.stringify(client);
    const inspectText = util.inspect(client, { depth: 5, showHidden: true });
    const ownKeys = Object.keys(client);

    expect(jsonText).toContain(TEST_EMAIL);
    expect(jsonText).not.toContain('SYNTHETIC_TEST_KEY_PAYLOAD');
    expect(jsonText).not.toContain('BEGIN PRIVATE KEY');
    expect(inspectText).not.toContain('SYNTHETIC_TEST_KEY_PAYLOAD');
    expect(ownKeys).not.toContain('privateKey');
  });

  it('allows unconfigured construction in mock mode but fails cleanly if live getClient() is called', () => {
    const client = new GoogleSheetsClientService({
      env: { USE_MOCK_PROVIDERS: 'true' },
    });

    expect(client.hasCredentials).toBe(false);
    expect(client.clientEmail).toBeNull();
    expect(client.mockMode).toBe(true);
    expect(() => client.getClient()).toThrow(GoogleSheetsConfigurationError);
  });

  it('rejects invalid service account JSON on construction', () => {
    expect(
      () =>
        new GoogleSheetsClientService({
          env: { GOOGLE_SHEETS_SERVICE_ACCOUNT_JSON: '{corrupted-json' },
        })
    ).toThrow(GoogleSheetsConfigurationError);
  });
});
