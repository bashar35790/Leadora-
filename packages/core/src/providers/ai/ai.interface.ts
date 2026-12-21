import {
  qualificationJsonSchema,
  type OutreachLanguage,
  type QualificationJson,
} from '@dokanmela/shared';

export type { OutreachLanguage, QualificationJson };

/**
 * A public evidence snippet sent to an AI provider.
 * Only publicly visible business information belongs here.
 */
export interface QualificationSnippet {
  /** Public surface where the snippet was found (FACEBOOK, WEBSITE, OSM, ...). */
  source?: string | null;
  /** Publicly visible text excerpt. */
  text: string;
  /** Public URL backing the excerpt. */
  sourceUrl?: string | null;
}

/**
 * Privacy-safe qualification payload sent to every AI provider.
 *
 * It intentionally contains only public business evidence: business name,
 * category, public snippets, and public source URLs. User records, internal
 * notes, activity history, and private metadata are never included.
 */
export interface QualificationInput {
  businessName: string;
  category: string;
  location: string;
  city?: string | null;
  publicSnippets: QualificationSnippet[];
  sourceUrls: string[];
  /** Public business phone (optional, only when publicly listed). */
  publicPhone?: string | null;
  /** Public business email (optional, only when publicly listed). */
  publicEmail?: string | null;
  outreachLanguage: OutreachLanguage;
}

/**
 * The single output shape returned by every AI provider.
 * `providerName` and `modelName` are audit metadata persisted with the result.
 */
export interface QualificationProviderOutput extends QualificationJson {
  providerName: string;
  modelName: string;
  rawModelResponse?: Record<string, unknown> | null;
}

/** Unified AI provider interface: one `qualify(input)` contract. */
export interface AiQualificationProvider {
  readonly name: string;
  readonly providerName?: string;
  readonly modelName?: string;
  qualify(input: QualificationInput): Promise<QualificationProviderOutput>;
}

export type AiProviderFailureKind =
  | 'QUOTA'
  | 'SERVER'
  | 'TIMEOUT'
  | 'BAD_REQUEST'
  | 'SCHEMA_INVALID'
  | 'CONFIG'
  | 'UNKNOWN';

export interface AiProviderErrorOptions {
  providerName?: string;
  status?: number | null;
  cause?: unknown;
  rawResponse?: unknown;
}

/** Classified provider failure used by AiProviderChain for fallback decisions. */
export class AiProviderError extends Error {
  readonly providerName: string;
  readonly kind: AiProviderFailureKind;
  readonly status: number | null;
  readonly rawResponse?: unknown;

  constructor(
    message: string,
    kind: AiProviderFailureKind,
    options: AiProviderErrorOptions = {}
  ) {
    super(message);
    this.name = 'AiProviderError';
    this.providerName = options.providerName ?? 'unknown';
    this.kind = kind;
    this.status = options.status ?? null;
    this.rawResponse = options.rawResponse;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }

  /** 429/quota failures trigger a provider cooldown and fall through. */
  get isQuota(): boolean {
    return this.kind === 'QUOTA';
  }

  /** Bad-request 4xx failures are bugs and must stop the fallback chain. */
  get isBadRequest(): boolean {
    return this.kind === 'BAD_REQUEST';
  }

  /** Whether the chain should try the next provider. */
  get shouldFallThrough(): boolean {
    return !this.isBadRequest && this.kind !== 'CONFIG';
  }
}

function readStatus(error: unknown): number | null {
  if (!error || typeof error !== 'object') {
    return null;
  }

  const record = error as Record<string, unknown>;
  const candidates = [
    record.status,
    record.statusCode,
    record.httpStatus,
    (record.response as { status?: unknown } | undefined)?.status,
    (record.error as { code?: unknown } | undefined)?.code,
    record.code,
  ];

  for (const candidate of candidates) {
    const value =
      typeof candidate === 'number'
        ? candidate
        : typeof candidate === 'string' && /^\d{3}$/.test(candidate)
          ? Number(candidate)
          : null;
    if (value !== null && value >= 100 && value <= 599) {
      return value;
    }
  }

  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/** Classifies an unknown provider/SDK/network failure into fallback categories. */
export function classifyAiProviderError(
  error: unknown,
  providerName = 'unknown'
): AiProviderError {
  if (error instanceof AiProviderError) {
    return error;
  }

  const message = errorMessage(error);
  const lower = message.toLowerCase();
  const status = readStatus(error);
  const name =
    error && typeof error === 'object' && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';

  if (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    status === 408 ||
    status === 504 ||
    /timed?\s*out|timeout|etimedout|aborted/i.test(message)
  ) {
    return new AiProviderError(`AI provider timed out: ${message}`, 'TIMEOUT', {
      providerName,
      status,
      cause: error,
    });
  }

  if (
    status === 429 ||
    /rate[\s_-]?limit|quota|too many requests|resource_exhausted|exceeded/i.test(
      lower
    )
  ) {
    return new AiProviderError(
      `AI provider quota or rate limit exceeded: ${message}`,
      'QUOTA',
      { providerName, status: status ?? 429, cause: error }
    );
  }

  if (status !== null && status >= 400 && status < 500) {
    return new AiProviderError(
      `AI provider rejected the request (${status}): ${message}`,
      'BAD_REQUEST',
      { providerName, status, cause: error }
    );
  }

  if (status !== null && status >= 500) {
    return new AiProviderError(
      `AI provider server error (${status}): ${message}`,
      'SERVER',
      { providerName, status, cause: error }
    );
  }

  if (
    /not configured|missing.*(key|model|base url)|configuration/i.test(lower)
  ) {
    return new AiProviderError(message, 'CONFIG', {
      providerName,
      cause: error,
    });
  }

  return new AiProviderError(
    `AI provider request failed: ${message}`,
    'UNKNOWN',
    {
      providerName,
      cause: error,
    }
  );
}

/**
 * Validates raw provider output against the shared qualification Zod schema.
 * Invalid JSON or schema mismatches are classified as `SCHEMA_INVALID` so the
 * chain can fall through to the next provider.
 */
export function validateProviderQualificationOutput(
  raw: unknown,
  input: Pick<QualificationInput, 'outreachLanguage'>,
  providerName: string,
  modelName: string,
  rawModelResponse?: unknown
): QualificationProviderOutput {
  if (typeof raw === 'string') {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!cleaned) {
      throw new AiProviderError(
        `${providerName} returned an empty qualification response`,
        'SCHEMA_INVALID',
        { providerName }
      );
    }
    try {
      raw = JSON.parse(cleaned);
    } catch (error) {
      throw new AiProviderError(
        `${providerName} returned invalid JSON that cannot be validated`,
        'SCHEMA_INVALID',
        { providerName, cause: error }
      );
    }
  }

  const parsed = qualificationJsonSchema.safeParse(raw);
  if (!parsed.success) {
    const flattened = parsed.error.flatten();
    const details = [
      ...Object.entries(flattened.fieldErrors).flatMap(([field, messages]) =>
        (messages ?? []).map(message => `${field}: ${message}`)
      ),
      ...flattened.formErrors,
    ].join('; ');
    throw new AiProviderError(
      `${providerName} response does not conform to the qualification schema${
        details ? `: ${details}` : ''
      }`,
      'SCHEMA_INVALID',
      { providerName, rawResponse: raw }
    );
  }

  if (parsed.data.outreachLanguage !== input.outreachLanguage) {
    throw new AiProviderError(
      `${providerName} response language "${parsed.data.outreachLanguage}" does not match requested language "${input.outreachLanguage}"`,
      'SCHEMA_INVALID',
      { providerName, rawResponse: raw }
    );
  }

  return {
    ...parsed.data,
    providerName,
    modelName,
    rawModelResponse:
      rawModelResponse && typeof rawModelResponse === 'object'
        ? (rawModelResponse as Record<string, unknown>)
        : { response: parsed.data },
  };
}

/**
 * Legacy context shape retained for callers that build qualification evidence
 * from persisted lead relations. It is converted to `QualificationInput`
 * before any provider is called.
 */
export interface AiQualificationLeadContext {
  businessName: string;
  category: string;
  location: string;
  city?: string | null;
  facebookUrl?: string | null;
  websiteUrl?: string | null;
  facebookEvidence?: string | null;
  websiteEvidence?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
}

export interface AiQualificationRequest {
  lead: AiQualificationLeadContext;
  outreachLanguage: OutreachLanguage;
}

export type AiQualificationResult = QualificationProviderOutput;
