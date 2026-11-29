import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma, Prisma } from '@dokanmela/db';
import {
  LeadQueryInput,
  WebsiteStatus,
  leadQuerySchema,
} from '@dokanmela/shared';
import { AppError } from '../middleware/errorHandler.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off', '']);

/**
 * `z.coerce.boolean()` treats any non-empty string as `true`, including the
 * literal `"false"`. Query strings are always strings, so normalise known
 * boolean query params before validation to keep `?includeUnknown=false`
 * behaving as expected.
 */
function normalizeBooleanQuery(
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

function buildLeadWhere(input: LeadQueryInput): Prisma.LeadWhereInput {
  const conditions: Prisma.LeadWhereInput[] = [];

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

function buildLeadOrderBy(
  input: LeadQueryInput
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

export async function listLeads(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = leadQuerySchema.parse(normalizeBooleanQuery(req.query));
    const where = buildLeadWhere(query);
    const orderBy = buildLeadOrderBy(query);
    const skip = (query.page - 1) * query.limit;

    const [leads, total] = await prisma.$transaction([
      prisma.lead.findMany({
        where,
        orderBy,
        skip,
        take: query.limit,
      }),
      prisma.lead.count({ where }),
    ]);

    const totalPages = Math.ceil(total / query.limit);

    res.status(200).json({
      success: true,
      data: {
        leads,
        pagination: {
          total,
          page: query.page,
          limit: query.limit,
          totalPages,
          hasNextPage: query.page < totalPages,
          hasPrevPage: query.page > 1,
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getLead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { id } = leadIdParamSchema.parse(req.params);

    const lead = await prisma.lead.findUnique({
      where: { id },
      include: {
        contacts: { orderBy: { extractedAt: 'desc' } },
        sources: { orderBy: { collectedAt: 'desc' } },
        scoreBreakdown: true,
        aiQualification: true,
        notes: {
          orderBy: { createdAt: 'desc' },
          include: {
            user: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    if (!lead) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    res.status(200).json({
      success: true,
      data: { lead },
    });
  } catch (error) {
    next(error);
  }
}
