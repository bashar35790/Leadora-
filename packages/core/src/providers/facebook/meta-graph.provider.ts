import { extractFacebookPageIdentifier } from '../../utils/facebook-url.js';

export const META_GRAPH_PROVIDER_NAME = 'META_GRAPH';

export const META_GRAPH_DEFAULT_BASE_URL = 'https://graph.facebook.com';

export const META_GRAPH_DEFAULT_API_VERSION = 'v21.0';

export const META_GRAPH_PAGE_FIELDS = [
  'id',
  'name',
  'verification_status',
  'link',
] as const;

const PERMISSION_ERROR_CODES = new Set([10, 102, 104, 190, 200]);
const NOT_FOUND_ERROR_CODES = new Set([803]);

export type MetaGraphStatus =
  | 'OK'
  | 'UNCONFIGURED'
  | 'INVALID_REFERENCE'
  | 'MISSING_PERMISSION'
  | 'NOT_FOUND'
  | 'ERROR';

export interface MetaGraphPage {
  id: string | null;
  name: string | null;
  verificationStatus: string | null;
  isVerified: boolean;
  link: string | null;
}

export interface MetaGraphPageResult {
  provider: string;
  status: MetaGraphStatus;
  configured: boolean;
  page: MetaGraphPage | null;
  fetchedAt: Date | null;
  errorCode: number | null;
  errorMessage: string | null;
}

export interface MetaGraphProviderOptions {
  accessToken?: string | null;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  apiVersion?: string;
}

export interface MetaGraphPageRequestOptions {
  accessToken: string;
  baseUrl?: string;
  apiVersion?: string;
}

export interface MetaGraphPageRequest {
  url: string;
  headers: Record<string, string>;
}

interface MetaGraphErrorPayload {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
}

export interface MetaGraphPayload {
  id?: string;
  name?: string;
  verification_status?: string | null;
  link?: string;
  error?: MetaGraphErrorPayload;
}

export interface MetaGraphPageProvider {
  readonly name: string;
  isConfigured(): boolean;
  getPageInfo(reference: string): Promise<MetaGraphPageResult>;
}

function normalizePageReference(
  reference: string | null | undefined
): string | null {
  if (!reference || typeof reference !== 'string') {
    return null;
  }

  const trimmed = reference.trim();

  if (!trimmed) {
    return null;
  }

  const fromUrl = extractFacebookPageIdentifier(trimmed);

  if (fromUrl) {
    return fromUrl;
  }

  if (/^[a-z0-9._-]+$/i.test(trimmed) && !/^\.+$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  return null;
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

function normalizeApiVersion(apiVersion: string): string {
  return apiVersion.trim().replace(/^\/+|\/+$/g, '');
}

function result(
  status: MetaGraphStatus,
  configured: boolean,
  overrides: Partial<MetaGraphPageResult> = {}
): MetaGraphPageResult {
  return {
    provider: META_GRAPH_PROVIDER_NAME,
    status,
    configured,
    page: null,
    fetchedAt: null,
    errorCode: null,
    errorMessage: null,
    ...overrides,
  };
}

function mapGraphError(
  httpStatus: number,
  error: MetaGraphErrorPayload | undefined
): MetaGraphPageResult {
  const errorCode =
    typeof error?.code === 'number' ? error.code : null;
  const errorMessage = error?.message ?? null;

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    (errorCode !== null && PERMISSION_ERROR_CODES.has(errorCode))
  ) {
    return result('MISSING_PERMISSION', true, { errorCode, errorMessage });
  }

  if (
    httpStatus === 404 ||
    (errorCode !== null && NOT_FOUND_ERROR_CODES.has(errorCode))
  ) {
    return result('NOT_FOUND', true, { errorCode, errorMessage });
  }

  return result('ERROR', true, {
    errorCode: errorCode ?? (httpStatus || null),
    errorMessage,
  });
}

export function buildMetaGraphPageRequest(
  reference: string,
  options: MetaGraphPageRequestOptions
): MetaGraphPageRequest {
  const accessToken = options.accessToken?.trim();

  if (!accessToken) {
    throw new Error('Meta Graph API access token is required');
  }

  const identifier = normalizePageReference(reference);

  if (!identifier) {
    throw new Error('A Facebook page ID or URL is required');
  }

  const baseUrl = normalizeBaseUrl(
    options.baseUrl ?? META_GRAPH_DEFAULT_BASE_URL
  );
  const apiVersion = normalizeApiVersion(
    options.apiVersion ?? META_GRAPH_DEFAULT_API_VERSION
  );
  const url = new URL(
    `${baseUrl}/${apiVersion}/${encodeURIComponent(identifier)}`
  );

  url.searchParams.set('fields', META_GRAPH_PAGE_FIELDS.join(','));

  return {
    url: url.toString(),
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
  };
}

/**
 * Optional Meta Graph API client. It only retrieves publicly available page
 * identity fields and never throws for missing credentials, insufficient
 * permissions, unknown pages, or transient network failures. Callers receive a
 * status describing why a page could not be inspected.
 */
export class MetaGraphProvider implements MetaGraphPageProvider {
  readonly name = META_GRAPH_PROVIDER_NAME;

  private readonly accessToken: string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly apiVersion: string;

  constructor(options: MetaGraphProviderOptions = {}) {
    const token = options.accessToken?.trim();
    this.accessToken = token ? token : null;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = options.baseUrl ?? META_GRAPH_DEFAULT_BASE_URL;
    this.apiVersion = options.apiVersion ?? META_GRAPH_DEFAULT_API_VERSION;
  }

  isConfigured(): boolean {
    return this.accessToken !== null;
  }

  async getPageInfo(reference: string): Promise<MetaGraphPageResult> {
    if (!this.accessToken) {
      return result('UNCONFIGURED', false);
    }

    if (!normalizePageReference(reference)) {
      return result('INVALID_REFERENCE', true);
    }

    const request = buildMetaGraphPageRequest(reference, {
      accessToken: this.accessToken,
      baseUrl: this.baseUrl,
      apiVersion: this.apiVersion,
    });

    let response: Response;

    try {
      response = await this.fetchImpl(request.url, {
        method: 'GET',
        headers: request.headers,
      });
    } catch {
      return result('ERROR', true, {
        errorMessage: 'Meta Graph API request failed due to a network error',
      });
    }

    let payload: MetaGraphPayload | null = null;

    try {
      payload = (await response.json()) as MetaGraphPayload;
    } catch {
      payload = null;
    }

    if (payload?.error) {
      return mapGraphError(response.status, payload.error);
    }

    if (!response.ok) {
      return mapGraphError(response.status, undefined);
    }

    const verificationStatus = payload?.verification_status ?? null;

    return result('OK', true, {
      page: {
        id: payload?.id ?? null,
        name: payload?.name ?? null,
        verificationStatus,
        isVerified:
          typeof verificationStatus === 'string' &&
          verificationStatus.toLowerCase() === 'verified',
        link: payload?.link ?? null,
      },
      fetchedAt: new Date(),
    });
  }
}

export function metaGraphProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  options: Omit<MetaGraphProviderOptions, 'accessToken'> = {}
): MetaGraphProvider {
  return new MetaGraphProvider({
    ...options,
    accessToken: env.META_ACCESS_TOKEN ?? null,
  });
}
