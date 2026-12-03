export interface ApiErrorPayload {
  message?: string;
  code?: string;
  details?: unknown;
}

export interface ApiResponseEnvelope<T> {
  success: boolean;
  data?: T;
  error?: ApiErrorPayload;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    status: number,
    code = 'API_ERROR',
    details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export type QueryParamValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Array<string | number | boolean>;

export interface ApiRequestOptions<TBody = unknown> extends Omit<
  RequestInit,
  'body' | 'method'
> {
  body?: TBody;
  query?: Record<string, QueryParamValue>;
  redirectOnUnauthorized?: boolean;
}

function buildUrl(
  path: string,
  query?: Record<string, QueryParamValue>
): string {
  let normalizedPath = path;

  if (!path.startsWith('http://') && !path.startsWith('https://')) {
    if (path.startsWith('/api/')) {
      normalizedPath = path;
    } else if (path.startsWith('/')) {
      normalizedPath = `/api/v1${path}`;
    } else {
      normalizedPath = `/api/v1/${path}`;
    }
  }

  if (!query) {
    return normalizedPath;
  }

  const params = new URLSearchParams();
  for (const [key, rawValue] of Object.entries(query)) {
    if (rawValue === undefined || rawValue === null || rawValue === '') {
      continue;
    }

    if (Array.isArray(rawValue)) {
      for (const item of rawValue) {
        params.append(key, String(item));
      }
    } else {
      params.set(key, String(rawValue));
    }
  }

  const queryString = params.toString();
  if (!queryString) {
    return normalizedPath;
  }

  return `${normalizedPath}${normalizedPath.includes('?') ? '&' : '?'}${queryString}`;
}

async function parseResponseBody<T>(
  response: Response
): Promise<ApiResponseEnvelope<T> | T | null> {
  if (response.status === 204) {
    return null;
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    const text = await response.text().catch(() => '');
    return text
      ? ({ success: false, error: { message: text } } as ApiResponseEnvelope<T>)
      : null;
  }

  try {
    return (await response.json()) as ApiResponseEnvelope<T> | T;
  } catch {
    return null;
  }
}

function isEnvelope<T>(value: unknown): value is ApiResponseEnvelope<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'success' in value &&
    typeof (value as ApiResponseEnvelope<T>).success === 'boolean'
  );
}

function handleUnauthorizedRedirect(shouldRedirect: boolean): void {
  if (!shouldRedirect || typeof window === 'undefined') {
    return;
  }

  if (!window.location.pathname.startsWith('/login')) {
    window.location.assign('/login');
  }
}

export async function apiFetch<TResponse, TBody = unknown>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: ApiRequestOptions<TBody> = {}
): Promise<TResponse> {
  const {
    body,
    query,
    headers: customHeaders,
    redirectOnUnauthorized = true,
    ...restInit
  } = options;

  const url = buildUrl(path, query);
  const headers = new Headers(customHeaders);

  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }

  let serializedBody: BodyInit | undefined;
  if (body !== undefined) {
    if (body instanceof FormData || typeof body === 'string') {
      serializedBody = body;
    } else {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      serializedBody = JSON.stringify(body);
    }
  } else if (method !== 'GET' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...restInit,
    method,
    headers,
    body: serializedBody,
    credentials: 'include',
  });

  const parsed = await parseResponseBody<TResponse>(response);

  if (!response.ok) {
    if (response.status === 401) {
      handleUnauthorizedRedirect(redirectOnUnauthorized);
    }

    if (isEnvelope<TResponse>(parsed) && parsed.error) {
      throw new ApiError(
        parsed.error.message || `Request failed with status ${response.status}`,
        response.status,
        parsed.error.code || 'API_ERROR',
        parsed.error.details
      );
    }

    throw new ApiError(
      response.statusText || `Request failed with status ${response.status}`,
      response.status
    );
  }

  if (isEnvelope<TResponse>(parsed)) {
    if (!parsed.success) {
      throw new ApiError(
        parsed.error?.message || 'Request failed',
        response.status,
        parsed.error?.code || 'API_ERROR',
        parsed.error?.details
      );
    }

    return parsed.data as TResponse;
  }

  return parsed as TResponse;
}

export const apiClient = {
  get<TResponse>(path: string, options?: ApiRequestOptions<never>) {
    return apiFetch<TResponse>('GET', path, options);
  },

  post<TResponse, TBody = unknown>(
    path: string,
    body?: TBody,
    options?: Omit<ApiRequestOptions<TBody>, 'body'>
  ) {
    return apiFetch<TResponse, TBody>('POST', path, { ...options, body });
  },

  put<TResponse, TBody = unknown>(
    path: string,
    body?: TBody,
    options?: Omit<ApiRequestOptions<TBody>, 'body'>
  ) {
    return apiFetch<TResponse, TBody>('PUT', path, { ...options, body });
  },

  patch<TResponse, TBody = unknown>(
    path: string,
    body?: TBody,
    options?: Omit<ApiRequestOptions<TBody>, 'body'>
  ) {
    return apiFetch<TResponse, TBody>('PATCH', path, { ...options, body });
  },

  delete<TResponse, TBody = unknown>(
    path: string,
    options?: ApiRequestOptions<TBody>
  ) {
    return apiFetch<TResponse, TBody>('DELETE', path, options);
  },
};
