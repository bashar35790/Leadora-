import type { AiQualification, Prisma, PrismaClient } from '@dokanmela/db';
import {
  QualificationStatus as DbQualificationStatus,
  prisma as defaultPrisma,
} from '@dokanmela/db';
import {
  qualificationJsonSchema,
  type OutreachLanguage,
  type QualificationJson,
} from '@dokanmela/shared';
import {
  AiProviderError,
  type AiQualificationProvider,
  type AiQualificationLeadContext,
  type AiQualificationResult,
  type QualificationInput,
  type QualificationProviderOutput,
} from '../providers/ai/ai.interface.js';
import {
  AiProviderChain,
  type AiProviderChainOutcome,
} from '../providers/ai/ai-provider.chain.js';
import {
  GEMINI_MODEL_ENV,
  GeminiClientService,
} from '../providers/ai/gemini-client.js';
import { MockAiQualificationProvider } from '../providers/ai/mock-ai.provider.js';
import {
  GEMINI_QUALIFICATION_RESPONSE_SCHEMA,
  GEMINI_QUALIFICATION_SYSTEM_INSTRUCTION,
  MAX_AI_EVIDENCE_CHARS,
  MAX_AI_OUTREACH_CHARS,
  MAX_AI_PITCH_CHARS,
  MAX_AI_PRODUCTS,
  MAX_AI_PRODUCT_CHARS,
  MAX_AI_SNIPPET_CHARS,
  MAX_AI_SUMMARY_CHARS,
  buildAiQualificationPrompt,
  buildQualificationPrompt,
  qualificationInputFromLeadContext,
} from '../providers/ai/qualification-prompt.js';
import { createConfiguredAiProviders } from '../providers/provider.factory.js';
import { ProviderQuota } from './provider-quota.service.js';
import {
  buildPrivacySafeQualificationInput,
  computeQualificationEvidenceHash as computePublicEvidenceHash,
  evaluateQualificationPreFilter,
  type QualificationLeadEvidenceRecord,
  type QualificationPreFilterReason,
} from './qualification-pre-filter.service.js';

export {
  GEMINI_QUALIFICATION_RESPONSE_SCHEMA,
  GEMINI_QUALIFICATION_SYSTEM_INSTRUCTION,
  MAX_AI_EVIDENCE_CHARS,
  MAX_AI_OUTREACH_CHARS,
  MAX_AI_PITCH_CHARS,
  MAX_AI_PRODUCTS,
  MAX_AI_PRODUCT_CHARS,
  MAX_AI_SNIPPET_CHARS,
  MAX_AI_SUMMARY_CHARS,
  buildAiQualificationPrompt,
  buildQualificationPrompt,
};

/** Alias of the single shared qualification Zod schema. */
export const aiQualificationModelResponseSchema = qualificationJsonSchema;

export type AiQualificationModelResponse = QualificationJson;

export class AiQualificationValidationError extends Error {
  constructor(
    message: string,
    readonly issues?: unknown
  ) {
    super(message);
    this.name = 'AiQualificationValidationError';
  }
}

export class AiQualificationGenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AiQualificationGenerationError';
  }
}

/** Non-retryable: the deterministic pre-filter rejected the lead. */
export class QualificationPreFilterError extends Error {
  readonly code = 'QUALIFICATION_PRE_FILTER';
  readonly retryable = false;
  readonly nonRetryable = true;

  constructor(
    message: string,
    readonly reasons: QualificationPreFilterReason[]
  ) {
    super(message);
    this.name = 'QualificationPreFilterError';
  }
}

/** Retryable: all configured AI providers failed with retryable errors. */
export class QualificationRetryableError extends Error {
  readonly code = 'QUALIFICATION_RETRYABLE';
  readonly retryable = true;
  readonly nonRetryable = false;

  constructor(
    message: string,
    readonly attempts: AiProviderChainOutcome extends { attempts: infer A }
      ? A
      : never = [] as never
  ) {
    super(message);
    this.name = 'QualificationRetryableError';
  }
}

/** Non-retryable: a provider rejected the request (4xx bug). */
export class QualificationBadRequestError extends Error {
  readonly code = 'QUALIFICATION_BAD_REQUEST';
  readonly retryable = false;
  readonly nonRetryable = true;

  constructor(
    message: string,
    readonly providerName: string | null = null
  ) {
    super(message);
    this.name = 'QualificationBadRequestError';
  }
}

export function isRetryableQualificationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const record = error as { retryable?: unknown; nonRetryable?: unknown };
  if (record.nonRetryable === true) {
    return false;
  }
  return record.retryable === true;
}

export function isNonRetryableQualificationError(error: unknown): boolean {
  return (
    error instanceof QualificationPreFilterError ||
    error instanceof QualificationBadRequestError ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { nonRetryable?: unknown }).nonRetryable === true)
  );
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanRequired(value: string | null | undefined): string {
  return (value ?? '').trim();
}

/** Normalizes a legacy lead context so hashing and prompts are stable. */
export function normalizeQualificationLeadContext(
  lead: AiQualificationLeadContext
): AiQualificationLeadContext {
  return {
    businessName: cleanRequired(lead.businessName),
    category: cleanRequired(lead.category),
    location: cleanRequired(lead.location),
    city: cleanText(lead.city),
    facebookUrl: cleanText(lead.facebookUrl),
    websiteUrl: cleanText(lead.websiteUrl),
    facebookEvidence: cleanText(lead.facebookEvidence),
    websiteEvidence: cleanText(lead.websiteEvidence),
    contactPhone: cleanText(lead.contactPhone),
    contactEmail: cleanText(lead.contactEmail),
  };
}

/**
 * SHA-256 of the publicly visible qualification evidence (legacy context or
 * unified input). Kept exported for callers and tests.
 */
export function computeQualificationEvidenceHash(
  input: QualificationInput | AiQualificationLeadContext
): string {
  return computePublicEvidenceHash(input);
}

const URL_PATTERN = /https?:\/\/[^\s<>"')]+/gi;
const EMAIL_PATTERN = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE_CANDIDATE_PATTERN = /\+?\d[\d\s().-]{6,}\d/g;

function stripUrls(text: string): string {
  return text.replace(URL_PATTERN, ' ');
}

function extractEmails(text: string): string[] {
  return Array.from(stripUrls(text).matchAll(EMAIL_PATTERN), match =>
    match[0].toLowerCase()
  );
}

function extractPhones(text: string): string[] {
  return Array.from(stripUrls(text).matchAll(PHONE_CANDIDATE_PATTERN), match =>
    match[0].replace(/\D/g, '')
  ).filter(digits => digits.length >= 10 && digits.length <= 15);
}

function collectAllowedContacts(
  input: QualificationInput | AiQualificationLeadContext
): { emails: Set<string>; phones: Set<string> } {
  const qualificationInput: QualificationInput =
    'publicSnippets' in input && Array.isArray(input.publicSnippets)
      ? input
      : qualificationInputFromLeadContext(input, 'bn');

  const sources = [
    qualificationInput.publicPhone,
    qualificationInput.publicEmail,
    ...qualificationInput.publicSnippets.map(snippet => snippet.text),
  ].filter((value): value is string => typeof value === 'string');

  const emails = new Set<string>();
  const phones = new Set<string>();

  for (const source of sources) {
    for (const email of extractEmails(source)) {
      emails.add(email);
    }
    for (const phone of extractPhones(source)) {
      phones.add(phone);
    }
  }

  return { emails, phones };
}

/**
 * Zero contact hallucination guardrail: every phone number or email address in
 * the generated copy must already appear in the supplied public evidence or
 * the lead's public contacts.
 */
export function assertNoHallucinatedContacts(
  response: AiQualificationModelResponse,
  input: QualificationInput | AiQualificationLeadContext
): void {
  const allowed = collectAllowedContacts(input);
  const fields = [
    response.businessSummary,
    response.identifiedProducts.join(' '),
    response.dokanMelaFitPitch,
    response.recommendedOutreach,
    response.productEvidenceSnippet ?? '',
    response.orderingEvidenceSnippet ?? '',
  ];

  for (const field of fields) {
    for (const email of extractEmails(field)) {
      if (!allowed.emails.has(email)) {
        throw new AiQualificationValidationError(
          `The AI response contains a contact detail that was not present in the public evidence: ${email}`
        );
      }
    }

    for (const phone of extractPhones(field)) {
      if (!allowed.phones.has(phone)) {
        throw new AiQualificationValidationError(
          `The AI response contains a contact detail that was not present in the public evidence: ${phone}`
        );
      }
    }
  }
}

/** Parses raw model text, tolerating accidental markdown code fences. */
export function parseAiQualificationResponseText(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) {
    throw new AiQualificationValidationError(
      'The AI response was empty and cannot be validated'
    );
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    throw new AiQualificationValidationError(
      'The AI response is not valid JSON'
    );
  }
}

/** Validates raw model output against the shared qualification Zod schema. */
export function validateAiQualificationResponse(
  raw: unknown
): AiQualificationModelResponse {
  const result = qualificationJsonSchema.safeParse(raw);

  if (!result.success) {
    const flattened = result.error.flatten();
    const details = [
      ...Object.entries(flattened.fieldErrors).flatMap(([field, messages]) =>
        (messages ?? []).map(message => `${field}: ${message}`)
      ),
      ...flattened.formErrors,
    ].join('; ');

    throw new AiQualificationValidationError(
      `The AI response does not conform to the qualification schema${
        details ? `: ${details}` : ''
      }`,
      flattened
    );
  }

  return result.data;
}

/* -------------------------------------------------------------------------- */
/* Legacy text-generator compatibility layer                                 */
/* -------------------------------------------------------------------------- */

export interface AiQualificationTextGenerationRequest {
  readonly systemInstruction: string;
  readonly prompt: string;
  readonly responseSchema: typeof GEMINI_QUALIFICATION_RESPONSE_SCHEMA;
  readonly lead: AiQualificationLeadContext;
  readonly outreachLanguage: OutreachLanguage;
}

export interface AiQualificationTextGenerationResult {
  readonly text: string;
  readonly model: string | null;
}

export interface AiQualificationTextGenerator {
  readonly name: string;
  generate(
    request: AiQualificationTextGenerationRequest
  ): Promise<AiQualificationTextGenerationResult>;
}

/** Calls Gemini with strict JSON schema enforcement. */
export class GeminiQualificationGenerator implements AiQualificationTextGenerator {
  readonly name = 'GEMINI';

  constructor(
    private readonly client:
      | GeminiClientService
      | {
          model: string;
          getClient(): {
            models: {
              generateContent(params: {
                model: string;
                contents: string;
                config: {
                  systemInstruction?: string;
                  responseMimeType: string;
                  responseSchema?: unknown;
                  temperature?: number;
                };
              }): Promise<{ text?: string }>;
            };
          };
        } = new GeminiClientService()
  ) {}

  async generate(
    request: AiQualificationTextGenerationRequest
  ): Promise<AiQualificationTextGenerationResult> {
    const response = await this.client.getClient().models.generateContent({
      model: this.client.model,
      contents: request.prompt,
      config: {
        systemInstruction: request.systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: request.responseSchema,
        temperature: 0.2,
      },
    });

    const text = response.text?.trim();
    if (!text) {
      throw new AiQualificationGenerationError(
        'Gemini returned an empty response for the qualification request'
      );
    }

    return { text, model: this.client.model };
  }
}

/** Adapts the deterministic mock provider to the legacy generator interface. */
export class MockQualificationGenerator implements AiQualificationTextGenerator {
  readonly name: string;

  constructor(private readonly provider = new MockAiQualificationProvider()) {
    this.name = provider.name;
  }

  async generate(
    request: AiQualificationTextGenerationRequest
  ): Promise<AiQualificationTextGenerationResult> {
    const input = qualificationInputFromLeadContext(
      request.lead,
      request.outreachLanguage
    );
    const result = await this.provider.qualify(input);

    return {
      text: JSON.stringify(result satisfies AiQualificationResult),
      model: result.modelName ?? null,
    };
  }
}

export function createDefaultQualificationGenerator(
  env: NodeJS.ProcessEnv = process.env
): AiQualificationTextGenerator {
  const useMock = (env.USE_MOCK_PROVIDERS ?? '').trim().toLowerCase();
  if (useMock === 'true' || useMock === '1' || useMock === 'yes') {
    return new MockQualificationGenerator();
  }
  return new GeminiQualificationGenerator(new GeminiClientService({ env }));
}

function deriveLegacyLeadContext(
  input: QualificationInput
): AiQualificationLeadContext {
  const facebookSnippets = input.publicSnippets
    .filter(snippet => /FACEBOOK|META/i.test(snippet.source ?? ''))
    .map(snippet => snippet.text);
  const websiteSnippets = input.publicSnippets
    .filter(snippet => !/FACEBOOK|META/i.test(snippet.source ?? ''))
    .map(snippet => snippet.text);
  const facebookUrl = input.sourceUrls.find(url =>
    /facebook\.com|fb\.com/i.test(url)
  );
  const websiteUrl = input.sourceUrls.find(
    url => !/facebook\.com|fb\.com/i.test(url)
  );
  return {
    businessName: input.businessName,
    category: input.category,
    location: input.location,
    city: input.city ?? null,
    facebookUrl: facebookUrl ?? null,
    websiteUrl: websiteUrl ?? null,
    facebookEvidence: facebookSnippets.join('\n') || null,
    websiteEvidence: websiteSnippets.join('\n') || null,
    contactPhone: input.publicPhone ?? null,
    contactEmail: input.publicEmail ?? null,
  };
}

/** Wraps the legacy text generator in the unified provider interface. */
class LegacyGeneratorProvider implements AiQualificationProvider {
  constructor(private readonly generator: AiQualificationTextGenerator) {}

  get name(): string {
    return this.generator.name;
  }

  get providerName(): string {
    return this.generator.name.toLowerCase();
  }

  get modelName(): string {
    const raw = (process.env[GEMINI_MODEL_ENV] ?? '').trim();
    return raw.startsWith('models/') ? raw.slice('models/'.length) : raw;
  }

  async qualify(
    input: QualificationInput
  ): Promise<QualificationProviderOutput> {
    const context = deriveLegacyLeadContext(input);
    const generation = await this.generator.generate({
      systemInstruction: GEMINI_QUALIFICATION_SYSTEM_INSTRUCTION,
      prompt: buildQualificationPrompt(input),
      responseSchema: GEMINI_QUALIFICATION_RESPONSE_SCHEMA,
      lead: context,
      outreachLanguage: input.outreachLanguage,
    });

    let parsed: unknown;
    try {
      parsed = parseAiQualificationResponseText(generation.text);
    } catch (error) {
      throw new AiProviderError(
        error instanceof Error ? error.message : String(error),
        'SCHEMA_INVALID',
        { providerName: this.providerName, cause: error }
      );
    }

    let validated: AiQualificationModelResponse;
    try {
      validated = validateAiQualificationResponse(parsed);
      if (validated.outreachLanguage !== input.outreachLanguage) {
        throw new AiQualificationValidationError(
          `The AI response language "${validated.outreachLanguage}" does not match the requested language "${input.outreachLanguage}"`
        );
      }
      assertNoHallucinatedContacts(validated, input);
    } catch (error) {
      throw new AiProviderError(
        error instanceof Error ? error.message : String(error),
        'SCHEMA_INVALID',
        { providerName: this.providerName, cause: error }
      );
    }

    const modelName = generation.model ?? this.modelName;
    return {
      ...validated,
      providerName: this.providerName,
      modelName,
      rawModelResponse: {
        provider: this.providerName,
        model: modelName,
        response: validated as unknown as Record<string, unknown>,
      },
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Qualification service                                                     */
/* -------------------------------------------------------------------------- */

export interface AiLeadQualificationInput {
  leadId: string;
  /** Legacy direct context; used when `leadRecord` is not supplied. */
  lead?: AiQualificationLeadContext & {
    websiteStatus?: string | null;
    hasPublicPhone?: boolean;
  };
  /** Persisted lead with public contacts/sources, built into a privacy-safe payload. */
  leadRecord?: QualificationLeadEvidenceRecord;
  /** Pre-filter website status (`HAS_WEBSITE` blocks AI qualification). */
  websiteStatus?: string | null;
  /** Pre-filter public phone availability flag. */
  hasPublicPhone?: boolean;
  outreachLanguage: OutreachLanguage;
  now?: Date;
  force?: boolean;
}

export interface AiLeadQualificationOutcome {
  qualification: AiQualification;
  evidenceHash: string;
  /** True when the stored qualification already matched the evidence hash. */
  skipped: boolean;
  providerName?: string | null;
  modelName?: string | null;
}

export interface AiLeadQualificationServiceOptions {
  client?: PrismaClient;
  /** Legacy generator injection. */
  generator?: AiQualificationTextGenerator;
  /** Explicit ordered provider list (tests). */
  providers?: readonly AiQualificationProvider[];
  chain?: AiProviderChain;
  quota?: ProviderQuota | null;
  env?: NodeJS.ProcessEnv;
  sleep?: (ms: number) => Promise<void>;
  logger?: Pick<Console, 'error' | 'warn' | 'info'>;
}

function requireText(value: string, label: string): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) {
    throw new Error(`A ${label} is required to qualify a lead`);
  }
  return trimmed;
}

function assertLanguage(value: OutreachLanguage): OutreachLanguage {
  if (value !== 'bn' && value !== 'en') {
    throw new Error(`Unsupported outreach language: ${String(value)}`);
  }
  return value;
}

function assertTimestamp(value: Date | undefined): Date {
  if (value === undefined) {
    return new Date();
  }
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new Error('The qualification timestamp must be a valid Date');
  }
  return value;
}

function hasPrismaAppSetting(client: PrismaClient): boolean {
  return Boolean(
    (client as unknown as { appSetting?: { findUnique?: unknown } }).appSetting
      ?.findUnique
  );
}

export class AiLeadQualificationService {
  private readonly client: PrismaClient;
  private readonly chain: AiProviderChain;
  private readonly quota: ProviderQuota | null;
  private readonly logger: Pick<Console, 'error' | 'warn' | 'info'>;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options: AiLeadQualificationServiceOptions = {}) {
    this.client = options.client ?? defaultPrisma;
    this.env = options.env ?? process.env;
    this.logger = options.logger ?? console;
    this.quota =
      options.quota !== undefined
        ? options.quota
        : hasPrismaAppSetting(this.client) ||
            Boolean((this.env.REDIS_URL ?? '').trim())
          ? new ProviderQuota({ client: this.client, env: this.env })
          : null;

    if (options.chain) {
      this.chain = options.chain;
    } else {
      const providers = options.providers
        ? [...options.providers]
        : options.generator
          ? [new LegacyGeneratorProvider(options.generator)]
          : createConfiguredAiProviders(this.env, { quota: this.quota });

      this.chain = new AiProviderChain({
        providers,
        quota: this.quota,
        env: this.env,
        ...(options.sleep ? { sleep: options.sleep } : {}),
        logger: this.logger,
      });
    }
  }

  async qualifyLead(
    input: AiLeadQualificationInput
  ): Promise<AiLeadQualificationOutcome> {
    const leadId = requireText(input.leadId, 'lead ID');
    const outreachLanguage = assertLanguage(input.outreachLanguage);
    const now = assertTimestamp(input.now);

    if (!input.lead && !input.leadRecord) {
      throw new Error('Lead evidence is required to qualify a lead');
    }

    const qualificationInput: QualificationInput = input.leadRecord
      ? buildPrivacySafeQualificationInput(input.leadRecord, outreachLanguage)
      : qualificationInputFromLeadContext(
          normalizeQualificationLeadContext(input.lead!),
          outreachLanguage
        );

    if (!qualificationInput.businessName) {
      throw new Error('A business name is required to qualify a lead');
    }
    if (!qualificationInput.category) {
      throw new Error('A business category is required to qualify a lead');
    }
    if (!qualificationInput.location) {
      throw new Error('A business location is required to qualify a lead');
    }

    // ---------------------------------------------------------------------
    // 1. Deterministic pre-filter (no AI call when rejected)
    // ---------------------------------------------------------------------
    const facebookUrl =
      input.leadRecord?.facebookUrl ?? input.lead?.facebookUrl ?? null;
    const websiteStatus =
      input.websiteStatus ??
      input.leadRecord?.websiteStatus ??
      input.lead?.websiteStatus ??
      'UNKNOWN';
    const hasPublicPhone =
      input.hasPublicPhone ??
      input.lead?.hasPublicPhone ??
      Boolean(
        qualificationInput.publicPhone ||
        input.leadRecord?.normalizedPhone ||
        input.leadRecord?.contacts?.some(
          contact =>
            (contact.type === 'PHONE' || contact.type === 'WHATSAPP') &&
            contact.verificationStatus !== 'INVALID'
        )
      );

    const preFilter = evaluateQualificationPreFilter({
      facebookUrl,
      websiteStatus,
      hasPublicPhone,
    });

    if (!preFilter.eligible) {
      await this.setLeadQualificationStatus(
        leadId,
        DbQualificationStatus.FAILED
      );
      this.logger.warn(
        `[QUALIFICATION_PRE_FILTER] Lead ${leadId} rejected: ${preFilter.reasons.join(', ')}`
      );
      throw new QualificationPreFilterError(
        `Lead ${leadId} did not pass the deterministic qualification pre-filter: ${preFilter.reasons.join(', ')}`,
        preFilter.reasons
      );
    }

    // ---------------------------------------------------------------------
    // 2. Evidence-hash skip
    // ---------------------------------------------------------------------
    const evidenceHash = computePublicEvidenceHash(qualificationInput);
    const existing = await this.client.aiQualification.findUnique({
      where: { leadId },
    });

    if (
      !input.force &&
      existing &&
      existing.evidenceHash === evidenceHash &&
      existing.outreachLanguage === outreachLanguage
    ) {
      await this.setLeadQualificationStatus(
        leadId,
        DbQualificationStatus.QUALIFIED
      );
      return {
        qualification: existing,
        evidenceHash,
        skipped: true,
        providerName: existing.providerName ?? null,
        modelName: existing.modelName ?? null,
      };
    }

    // ---------------------------------------------------------------------
    // 3. Provider fallback chain
    // ---------------------------------------------------------------------
    const outcome = await this.chain.qualify(qualificationInput);

    if (!outcome.ok) {
      if (outcome.reason === 'BAD_REQUEST') {
        await this.setLeadQualificationStatus(
          leadId,
          DbQualificationStatus.FAILED
        );
        this.logger.error(
          '[AI_PROVIDER_BAD_REQUEST_BUG] Non-retryable provider bad request; qualification marked FAILED',
          {
            leadId,
            providerName: outcome.bug?.providerName ?? null,
            status: outcome.bug?.status ?? null,
            message: outcome.message,
          }
        );
        throw new QualificationBadRequestError(
          outcome.message,
          outcome.bug?.providerName ?? null
        );
      }

      await this.setLeadQualificationStatus(
        leadId,
        DbQualificationStatus.PENDING
      );
      throw new QualificationRetryableError(outcome.message, outcome.attempts);
    }

    const result = outcome.result;

    // Defense in depth: every provider output must pass the shared schema and
    // zero-hallucinated-contact guardrails before persistence.
    const validated = validateAiQualificationResponse(result);
    if (validated.outreachLanguage !== outreachLanguage) {
      await this.setLeadQualificationStatus(
        leadId,
        DbQualificationStatus.FAILED
      );
      throw new QualificationBadRequestError(
        `The AI response language "${validated.outreachLanguage}" does not match the requested language "${outreachLanguage}"`,
        outcome.providerName
      );
    }

    assertNoHallucinatedContacts(validated, qualificationInput);

    const providerName = result.providerName || outcome.providerName;
    const modelName = result.modelName || outcome.modelName;

    const rawModelResponse: Prisma.InputJsonObject = {
      provider: providerName,
      model: modelName,
      ...(result.rawModelResponse &&
      typeof result.rawModelResponse === 'object' &&
      !Array.isArray(result.rawModelResponse)
        ? (result.rawModelResponse as Prisma.InputJsonObject)
        : { response: validated as unknown as Prisma.InputJsonObject }),
    };

    const data = {
      businessSummary: validated.businessSummary,
      identifiedProducts: validated.identifiedProducts,
      hasProductShowcase: validated.hasProductShowcase,
      productEvidenceSnippet: validated.productEvidenceSnippet,
      productEvidenceUrl: validated.productEvidenceUrl,
      hasOnlineOrdering: validated.hasOnlineOrdering,
      orderingEvidenceSnippet: validated.orderingEvidenceSnippet,
      orderingEvidenceUrl: validated.orderingEvidenceUrl,
      dokanMelaFitPitch: validated.dokanMelaFitPitch,
      recommendedOutreach: validated.recommendedOutreach,
      outreachLanguage: validated.outreachLanguage,
      providerName,
      modelName,
      evidenceHash,
      rawModelResponse,
      qualifiedAt: now,
    };

    const qualification = await this.client.aiQualification.upsert({
      where: { leadId },
      create: { leadId, ...data },
      update: data,
    });

    await this.setLeadQualificationStatus(
      leadId,
      DbQualificationStatus.QUALIFIED
    );

    return {
      qualification,
      evidenceHash,
      skipped: false,
      providerName,
      modelName,
    };
  }

  private async setLeadQualificationStatus(
    leadId: string,
    status: DbQualificationStatus
  ): Promise<void> {
    const lead = (
      this.client as unknown as {
        lead?: {
          update?: (args: {
            where: { id: string };
            data: { qualificationStatus: DbQualificationStatus };
          }) => Promise<unknown>;
        };
      }
    ).lead;

    if (!lead?.update) {
      return;
    }

    await lead.update({
      where: { id: leadId },
      data: { qualificationStatus: status },
    });
  }
}
