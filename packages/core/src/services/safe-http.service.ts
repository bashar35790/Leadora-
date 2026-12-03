import {
  SsrfError,
  SsrfGuard,
  type SsrfValidationResult,
} from '../utils/ssrf-guard.js';

export const SAFE_HTTP_TIMEOUT_MS = 5000;

export const SAFE_HTTP_MAX_REDIRECTS = 3;

export const SAFE_HTTP_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export const SAFE_HTTP_USER_AGENT =
  'DokanMelaLeadFinder/1.0 (+https://dokanmela.local)';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type SafeHttpMethod = 'GET' | 'HEAD';

export type SafeHttpOutcome =
  | 'OK'
  | 'TIMEOUT'
  | 'NETWORK_ERROR'
  | 'TOO_MANY_REDIRECTS';

export interface SafeHttpRedirectHop {
  from: string;
  to: string;
  status: number;
}

export interface SafeHttpProbeOptions {
  method?: SafeHttpMethod;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  headers?: Record<string, string>;
  userAgent?: string;
}

export interface SafeHttpServiceOptions {
  guard?: SsrfGuard;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  userAgent?: string;
}

export interface SafeHttpProbeResult {
  requestedUrl: string;
  finalUrl: string;
  method: SafeHttpMethod;
  outcome: SafeHttpOutcome;
  status: number | null;
  ok: boolean;
  headers: Record<string, string>;
  contentType: string | null;
  body: string | null;
  truncated: boolean;
  bytesRead: number;
  redirects: number;
  redirectChain: SafeHttpRedirectHop[];
  timedOut: boolean;
  durationMs: number;
  error: string | null;
}

interface ProbeContext {
  finalUrl: string;
  redirectChain: SafeHttpRedirectHop[];
}

interface ProbeExecutionOptions {
  method: SafeHttpMethod;
  maxRedirects: number;
  maxBytes: number;
  headers: Record<string, string>;
  durationStart: number;
  signal: AbortSignal;
}

class SafeHttpTimeoutError extends Error {
  constructor() {
    super('The outbound request timed out');
    this.name = 'SafeHttpTimeoutError';
  }
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    ((error as { name?: string }).name === 'AbortError' ||
      (error as { name?: string }).name === 'TimeoutError')
  );
}

function clampPositive(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.trunc(value));
}

function clampRedirects(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.trunc(value));
}

function headersToObject(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};

  headers.forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });

  return result;
}

function buildResult(
  input: Omit<
    SafeHttpProbeResult,
    'ok' | 'redirects' | 'timedOut' | 'durationMs' | 'error'
  > &
    Partial<
      Pick<SafeHttpProbeResult, 'timedOut' | 'durationMs' | 'error'>
    >
): SafeHttpProbeResult {
  const { timedOut, durationMs, error, ...rest } = input;
  const status = rest.status;

  return {
    ...rest,
    ok: status !== null && status >= 200 && status < 300,
    redirects: rest.redirectChain.length,
    timedOut: timedOut ?? false,
    durationMs: durationMs ?? 0,
    error: error ?? null,
  };
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    return;
  }
}

/**
 * Hardened HTTP client for inspecting untrusted public URLs. Every request and
 * redirect target is validated by the SSRF guard, the total probe is bounded by
 * a timeout, the redirect chain is capped, and response bodies are streamed
 * with a strict byte limit.
 */
export class SafeHttpService {
  private readonly guard: SsrfGuard;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly maxRedirects: number;
  private readonly maxBytes: number;
  private readonly userAgent: string;

  constructor(options: SafeHttpServiceOptions = {}) {
    this.guard = options.guard ?? new SsrfGuard();
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = clampPositive(
      options.timeoutMs,
      SAFE_HTTP_TIMEOUT_MS
    );
    this.maxRedirects = clampRedirects(
      options.maxRedirects,
      SAFE_HTTP_MAX_REDIRECTS
    );
    this.maxBytes = clampPositive(
      options.maxBytes,
      SAFE_HTTP_MAX_RESPONSE_BYTES
    );
    this.userAgent = options.userAgent ?? SAFE_HTTP_USER_AGENT;
  }

  async probe(
    input: string | URL,
    options: SafeHttpProbeOptions = {}
  ): Promise<SafeHttpProbeResult> {
    const requestedUrl = input instanceof URL ? input.toString() : String(input);
    const method = options.method ?? 'GET';
    const timeoutMs = clampPositive(options.timeoutMs, this.timeoutMs);
    const maxRedirects = clampRedirects(
      options.maxRedirects,
      this.maxRedirects
    );
    const maxBytes = clampPositive(options.maxBytes, this.maxBytes);
    const headers: Record<string, string> = {
      'User-Agent': options.userAgent ?? this.userAgent,
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8,*/*;q=0.5',
      ...options.headers,
    };

    const controller = new AbortController();
    const context: ProbeContext = {
      finalUrl: requestedUrl,
      redirectChain: [],
    };
    const durationStart = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new SafeHttpTimeoutError());
      }, timeoutMs);
    });

    try {
      return await Promise.race([
        this.executeProbe(
          input,
          {
            method,
            maxRedirects,
            maxBytes,
            headers,
            durationStart,
            signal: controller.signal,
          },
          context
        ),
        timeoutPromise,
      ]);
    } catch (error) {
      if (error instanceof SafeHttpTimeoutError) {
        return buildResult({
          requestedUrl,
          finalUrl: context.finalUrl,
          method,
          outcome: 'TIMEOUT',
          status: null,
          headers: {},
          contentType: null,
          body: null,
          truncated: false,
          bytesRead: 0,
          redirectChain: [...context.redirectChain],
          timedOut: true,
          durationMs: Date.now() - durationStart,
          error: `Request timed out after ${timeoutMs}ms`,
        });
      }

      throw error;
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  private async executeProbe(
    input: string | URL,
    options: ProbeExecutionOptions,
    context: ProbeContext
  ): Promise<SafeHttpProbeResult> {
    let current: SsrfValidationResult = await this.guard.assertSafeUrl(input);
    context.finalUrl = current.url.toString();

    for (;;) {
      let response: Response;

      try {
        response = await this.fetchImpl(current.url.toString(), {
          method: options.method,
          redirect: 'manual',
          signal: options.signal,
          headers: options.headers,
        });
      } catch (error) {
        if (isAbortError(error)) {
          throw new SafeHttpTimeoutError();
        }

        return buildResult({
          requestedUrl: context.finalUrl,
          finalUrl: current.url.toString(),
          method: options.method,
          outcome: 'NETWORK_ERROR',
          status: null,
          headers: {},
          contentType: null,
          body: null,
          truncated: false,
          bytesRead: 0,
          redirectChain: [...context.redirectChain],
          durationMs: Date.now() - options.durationStart,
          error:
            error instanceof Error
              ? error.message
              : 'The outbound request failed',
        });
      }

      const status = response.status;
      const location = response.headers.get('location');

      if (REDIRECT_STATUSES.has(status) && location) {
        if (context.redirectChain.length >= options.maxRedirects) {
          await cancelBody(response);

          return buildResult({
            requestedUrl:
              context.redirectChain[0]?.from ?? current.url.toString(),
            finalUrl: current.url.toString(),
            method: options.method,
            outcome: 'TOO_MANY_REDIRECTS',
            status,
            headers: headersToObject(response.headers),
            contentType: response.headers.get('content-type'),
            body: null,
            truncated: false,
            bytesRead: 0,
            redirectChain: [...context.redirectChain],
            durationMs: Date.now() - options.durationStart,
            error: `Exceeded the maximum of ${options.maxRedirects} redirects`,
          });
        }

        let nextUrl: URL;

        try {
          nextUrl = new URL(location, current.url);
        } catch {
          throw new SsrfError(
            'The redirect target URL is invalid',
            'INVALID_URL',
            current.hostname
          );
        }

        const validated = await this.guard.assertSafeUrl(nextUrl);
        context.redirectChain.push({
          from: current.url.toString(),
          to: validated.url.toString(),
          status,
        });
        context.finalUrl = validated.url.toString();
        current = validated;
        await cancelBody(response);
        continue;
      }

      let bodyInfo: {
        body: string;
        bytesRead: number;
        truncated: boolean;
      };

      try {
        bodyInfo = await this.readBody(response, options, options.maxBytes);
      } catch (error) {
        if (isAbortError(error)) {
          throw new SafeHttpTimeoutError();
        }

        return buildResult({
          requestedUrl:
            context.redirectChain[0]?.from ?? current.url.toString(),
          finalUrl: current.url.toString(),
          method: options.method,
          outcome: 'NETWORK_ERROR',
          status,
          headers: headersToObject(response.headers),
          contentType: response.headers.get('content-type'),
          body: null,
          truncated: false,
          bytesRead: 0,
          redirectChain: [...context.redirectChain],
          durationMs: Date.now() - options.durationStart,
          error:
            error instanceof Error
              ? error.message
              : 'Failed to read the response body',
        });
      }

      return buildResult({
        requestedUrl:
          context.redirectChain[0]?.from ?? current.url.toString(),
        finalUrl: current.url.toString(),
        method: options.method,
        outcome: 'OK',
        status,
        headers: headersToObject(response.headers),
        contentType: response.headers.get('content-type'),
        body: bodyInfo.body,
        truncated: bodyInfo.truncated,
        bytesRead: bodyInfo.bytesRead,
        redirectChain: [...context.redirectChain],
        durationMs: Date.now() - options.durationStart,
      });
    }
  }

  private async readBody(
    response: Response,
    options: ProbeExecutionOptions,
    maxBytes: number
  ): Promise<{ body: string; bytesRead: number; truncated: boolean }> {
    if (
      options.method === 'HEAD' ||
      response.status === 204 ||
      response.status === 304 ||
      response.body === null
    ) {
      return { body: '', bytesRead: 0, truncated: false };
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytesRead = 0;
    let truncated = false;

    try {
      for (;;) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        if (!value || value.byteLength === 0) {
          continue;
        }

        const remaining = maxBytes - bytesRead;

        if (remaining <= 0) {
          truncated = true;
          await reader.cancel().catch(() => undefined);
          break;
        }

        if (value.byteLength > remaining) {
          chunks.push(value.subarray(0, remaining));
          bytesRead = maxBytes;
          truncated = true;
          await reader.cancel().catch(() => undefined);
          break;
        }

        chunks.push(value);
        bytesRead += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }

    const body =
      bytesRead > 0
        ? Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString(
            'utf8'
          )
        : '';

    return { body, bytesRead, truncated };
  }
}
