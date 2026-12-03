export type OutreachLanguage = 'bn' | 'en';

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

export interface AiQualificationResult {
  businessSummary: string;
  identifiedProducts: string[];
  hasProductShowcase: boolean;
  productEvidenceSnippet: string | null;
  productEvidenceUrl: string | null;
  hasOnlineOrdering: boolean;
  orderingEvidenceSnippet: string | null;
  orderingEvidenceUrl: string | null;
  dokanMelaFitPitch: string;
  recommendedOutreach: string;
  outreachLanguage: OutreachLanguage;
  rawModelResponse?: Record<string, unknown> | null;
}

export interface AiQualificationProvider {
  readonly name: string;
  qualify(input: AiQualificationRequest): Promise<AiQualificationResult>;
}
