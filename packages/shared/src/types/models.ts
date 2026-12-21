import {
  Role,
  LeadStatus,
  WebsiteStatus,
  QualificationStatus,
  VerificationStatus,
  ContactType,
  JobType,
  JobStatus,
  JobStage,
} from './enums.js';

export interface UserDto {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface SearchJobDto {
  id: string;
  status: JobStatus;
  stage: JobStage;
  category: string;
  location: string;
  keywords: string[];
  leadLimit: number;
  requireFacebook: boolean;
  requirePhone: boolean;
  noWebsiteOnly: boolean;
  includeUnknownWebsite: boolean;
  progress: number;
  totalFound: number;
  qualifiedCount: number;
  errorMessage?: string | null;
  startedAt?: Date | string | null;
  completedAt?: Date | string | null;
  createdById: string;
  createdBy?: UserDto;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface JobRunDto {
  id: string;
  searchJobId: string;
  jobType: JobType;
  bullmqJobId: string;
  status: JobStatus;
  attempts: number;
  errorMessage?: string | null;
  errorStack?: string | null;
  startedAt?: Date | string | null;
  finishedAt?: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface LeadContactDto {
  id: string;
  leadId: string;
  type: ContactType;
  value: string;
  verificationStatus: VerificationStatus;
  sourceUrl: string;
  extractedAt: Date | string;
}

export interface LeadSourceDto {
  id: string;
  leadId: string;
  provider: string;
  externalId?: string | null;
  sourceUrl?: string | null;
  metadata?: Record<string, unknown> | null;
  collectedAt: Date | string;
  refreshAfter?: Date | string | null;
}

export interface LeadScoreDto {
  id: string;
  leadId: string;
  activeFacebookScore: number;
  noWebsiteScore: number;
  phoneAvailableScore: number;
  emailAvailableScore: number;
  productActivityScore: number;
  onlineOrderingScore: number;
  totalScore: number;
  calculatedAt: Date | string;
}

export interface AiQualificationDto {
  id: string;
  leadId: string;
  businessSummary: string;
  identifiedProducts: string[];
  hasProductShowcase: boolean;
  productEvidenceSnippet?: string | null;
  productEvidenceUrl?: string | null;
  hasOnlineOrdering: boolean;
  orderingEvidenceSnippet?: string | null;
  orderingEvidenceUrl?: string | null;
  dokanMelaFitPitch: string;
  recommendedOutreach: string;
  outreachLanguage: string;
  providerName?: string | null;
  modelName?: string | null;
  evidenceHash?: string | null;
  rawModelResponse?: Record<string, unknown> | null;
  qualifiedAt: Date | string;
}

export interface LeadNoteDto {
  id: string;
  leadId: string;
  userId: string;
  user?: Pick<UserDto, 'id' | 'name' | 'email'>;
  text: string;
  createdAt: Date | string;
}

export interface ActivityLogDto {
  id: string;
  userId?: string | null;
  user?: Pick<UserDto, 'id' | 'name' | 'email'> | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
  createdAt: Date | string;
}

export interface LeadDto {
  id: string;
  businessName: string;
  normalizedName: string;
  category: string;
  location: string;
  address?: string | null;
  city?: string | null;
  status: LeadStatus;
  createdById?: string | null;
  firstDiscoveredByJobId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  osmId?: string | null;
  qualificationStatus: QualificationStatus;
  facebookUrl?: string | null;
  facebookPageId?: string | null;
  hasActiveFacebook: boolean;
  websiteUrl?: string | null;
  normalizedDomain?: string | null;
  websiteStatus: WebsiteStatus;
  websiteCheckedAt?: Date | string | null;
  normalizedPhone?: string | null;
  totalScore: number;
  contacts?: LeadContactDto[];
  sources?: LeadSourceDto[];
  scoreBreakdown?: LeadScoreDto | null;
  aiQualification?: AiQualificationDto | null;
  notes?: LeadNoteDto[];
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface AppSettingDto {
  key: string;
  value: unknown;
  updatedById?: string | null;
  updatedAt: Date | string;
}

export interface PaginationParams {
  page?: number;
  limit?: number;
}

export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  };
}
