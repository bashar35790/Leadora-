import type { Request } from 'express';
import type { Prisma } from '@dokanmela/db';
import { WebsiteStatus, type LeadQueryInput } from '@dokanmela/shared';

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off', '']);

/**
 * `z.coerce.boolean()` treats any non-empty string as `true`, including the
 * literal `"false"`. Query strings are always strings, so normalise known
 * boolean query params before validation to keep `?includeUnknown=false`
 * behaving as expected.
 */
export function normalizeBooleanQuery(
  query: Request['query']
): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...query };
  const raw = normalized.includeUnknown;

  if (typeof raw === 'string') {
    const value = raw.trim().toLowerCase();
    if (TRUE_VALUES.has(value)) {
      normalized.includeUnknown = true;
    } else if (FALSE_VALUES.has(value)) {
      normalized.includeUnknown = false;
    }
  }

  return normalized;
}

export interface LeadFilterInput {
  createdById: string;
  search?: string;
  category?: string;
  city?: string;
  status?: LeadQueryInput['status'];
  minScore?: number;
  websiteStatus?: LeadQueryInput['websiteStatus'];
  includeUnknown?: boolean;
  leadIds?: string[];
}

export function buildLeadWhere(input: LeadFilterInput): Prisma.LeadWhereInput {
  const conditions: Prisma.LeadWhereInput[] = [
    { createdById: input.createdById },
  ];

  if (input.leadIds && input.leadIds.length > 0) {
    conditions.push({ id: { in: input.leadIds } });
  }

  if (input.search) {
    const term = input.search;
    conditions.push({
      OR: [
        { businessName: { contains: term, mode: 'insensitive' } },
        { normalizedName: { contains: term, mode: 'insensitive' } },
        { category: { contains: term, mode: 'insensitive' } },
        { city: { contains: term, mode: 'insensitive' } },
        { location: { contains: term, mode: 'insensitive' } },
        { normalizedPhone: { contains: term, mode: 'insensitive' } },
        { facebookUrl: { contains: term, mode: 'insensitive' } },
      ],
    });
  }

  if (input.category) {
    conditions.push({
      category: { equals: input.category, mode: 'insensitive' },
    });
  }

  if (input.city) {
    conditions.push({ city: { equals: input.city, mode: 'insensitive' } });
  }

  if (input.status) {
    conditions.push({ status: input.status });
  }

  if (input.minScore !== undefined) {
    conditions.push({ totalScore: { gte: input.minScore } });
  }

  if (input.websiteStatus) {
    const websiteStatuses =
      input.websiteStatus === WebsiteStatus.NO_WEBSITE_FOUND &&
      input.includeUnknown
        ? [WebsiteStatus.NO_WEBSITE_FOUND, WebsiteStatus.UNKNOWN]
        : [input.websiteStatus];

    conditions.push({ websiteStatus: { in: websiteStatuses } });
  } else if (input.includeUnknown) {
    // No explicit status selected, but UNKNOWN should be treated as part of
    // the "no website discovered" bucket.
    conditions.push({
      websiteStatus: {
        in: [WebsiteStatus.NO_WEBSITE_FOUND, WebsiteStatus.UNKNOWN],
      },
    });
  }

  return conditions.length > 0 ? { AND: conditions } : {};
}

export function buildLeadOrderBy(
  input: Pick<LeadQueryInput, 'sortBy' | 'sortOrder'>
): Prisma.LeadOrderByWithRelationInput[] {
  const sortFields: Record<
    LeadQueryInput['sortBy'],
    Prisma.LeadOrderByWithRelationInput
  > = {
    totalScore: { totalScore: input.sortOrder },
    createdAt: { createdAt: input.sortOrder },
    businessName: { businessName: input.sortOrder },
    status: { status: input.sortOrder },
  };

  return [sortFields[input.sortBy], { id: 'asc' }];
}
