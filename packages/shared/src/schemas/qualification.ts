import { z } from 'zod';

/** Supported outreach copy languages for AI qualification output. */
export type OutreachLanguage = 'bn' | 'en';

/** Shared limits for AI qualification output. */
export const MAX_AI_SUMMARY_CHARS = 2000;
export const MAX_AI_PITCH_CHARS = 2000;
export const MAX_AI_OUTREACH_CHARS = 1000;
export const MAX_AI_SNIPPET_CHARS = 500;
export const MAX_AI_PRODUCTS = 20;
export const MAX_AI_PRODUCT_CHARS = 120;

function nullableText(maxLength: number) {
  return z.preprocess(
    value =>
      typeof value === 'string' && value.trim().length === 0 ? null : value,
    z.string().trim().min(1).max(maxLength).nullable()
  );
}

function nullableUrl() {
  return z.preprocess(
    value =>
      typeof value === 'string' && value.trim().length === 0 ? null : value,
    z.string().trim().url().max(2048).nullable()
  );
}

/**
 * The single shared qualification schema enforced for every AI provider.
 *
 * Refinements guarantee a positive product/ordering flag is backed by a
 * non-empty verbatim snippet, and a negative flag is not contradicted by one.
 */
export const qualificationJsonSchema = z
  .object({
    businessSummary: z.string().trim().min(1).max(MAX_AI_SUMMARY_CHARS),
    identifiedProducts: z
      .array(z.string().trim().min(1).max(MAX_AI_PRODUCT_CHARS))
      .max(MAX_AI_PRODUCTS),
    hasProductShowcase: z.boolean(),
    productEvidenceSnippet: nullableText(MAX_AI_SNIPPET_CHARS),
    productEvidenceUrl: nullableUrl(),
    hasOnlineOrdering: z.boolean(),
    orderingEvidenceSnippet: nullableText(MAX_AI_SNIPPET_CHARS),
    orderingEvidenceUrl: nullableUrl(),
    dokanMelaFitPitch: z.string().trim().min(1).max(MAX_AI_PITCH_CHARS),
    recommendedOutreach: z.string().trim().min(1).max(MAX_AI_OUTREACH_CHARS),
    outreachLanguage: z.enum(['bn', 'en'] as const),
  })
  .superRefine((value, ctx) => {
    if (value.hasProductShowcase && !value.productEvidenceSnippet) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['productEvidenceSnippet'],
        message:
          'productEvidenceSnippet is required when hasProductShowcase is true',
      });
    }

    if (!value.hasProductShowcase && value.productEvidenceSnippet) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['productEvidenceSnippet'],
        message:
          'productEvidenceSnippet must be null when hasProductShowcase is false',
      });
    }

    if (value.hasOnlineOrdering && !value.orderingEvidenceSnippet) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['orderingEvidenceSnippet'],
        message:
          'orderingEvidenceSnippet is required when hasOnlineOrdering is true',
      });
    }

    if (!value.hasOnlineOrdering && value.orderingEvidenceSnippet) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['orderingEvidenceSnippet'],
        message:
          'orderingEvidenceSnippet must be null when hasOnlineOrdering is false',
      });
    }
  });

export type QualificationJson = z.infer<typeof qualificationJsonSchema>;

/** Alias kept for callers that refer to the response schema explicitly. */
export const qualificationResponseSchema = qualificationJsonSchema;
