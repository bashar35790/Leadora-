import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { CACHE_KEYS, cacheService } from '@dokanmela/core';
import { prisma, type Prisma } from '@dokanmela/db';
import { bulkDeleteLeadsSchema, leadQuerySchema } from '@dokanmela/shared';
import { setAuditContext } from '../middleware/audit-logger.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  buildLeadOrderBy,
  buildLeadWhere,
  normalizeBooleanQuery,
} from '../utils/lead-query.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

async function invalidateUserAnalyticsCache(userId: string): Promise<void> {
  if (typeof cacheService?.del === 'function') {
    await cacheService
      .del(CACHE_KEYS.analyticsOverview(userId))
      .catch(() => undefined);
  }
}

export async function listLeads(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const query = leadQuerySchema.parse(normalizeBooleanQuery(req.query));
    const where = buildLeadWhere({ ...query, createdById: userId });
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
    const userId = req.user?.id;
    if (!userId) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const { id } = leadIdParamSchema.parse(req.params);

    const lead = await prisma.lead.findFirst({
      where: { id, createdById: userId },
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

export async function deleteLead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const { id } = leadIdParamSchema.parse(req.params);

    const result = await prisma.lead.deleteMany({
      where: { id, createdById: userId },
    });

    if (result.count === 0) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    await invalidateUserAnalyticsCache(userId);

    setAuditContext(res, {
      entityId: id,
      metadata: { scope: 'SINGLE', deletedCount: result.count },
    });

    res.status(200).json({
      success: true,
      data: {
        deletedCount: result.count,
        leadId: id,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteAllLeads(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    const input = bulkDeleteLeadsSchema.parse(req.body ?? {});
    const requestedIds = input.leadIds
      ? Array.from(new Set(input.leadIds))
      : undefined;

    const where: Prisma.LeadWhereInput =
      requestedIds && requestedIds.length > 0
        ? { id: { in: requestedIds }, createdById: userId }
        : { createdById: userId };

    const result = await prisma.lead.deleteMany({ where });

    await invalidateUserAnalyticsCache(userId);

    setAuditContext(res, {
      ...(requestedIds ? { entityIds: requestedIds } : { entityId: userId }),
      metadata: {
        scope: requestedIds ? 'SELECTED' : 'ALL',
        deletedCount: result.count,
      },
    });

    res.status(200).json({
      success: true,
      data: {
        deletedCount: result.count,
      },
    });
  } catch (error) {
    next(error);
  }
}
