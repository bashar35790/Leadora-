import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '@dokanmela/db';
import { leadQuerySchema } from '@dokanmela/shared';
import { AppError } from '../middleware/errorHandler.js';
import {
  buildLeadOrderBy,
  buildLeadWhere,
  normalizeBooleanQuery,
} from '../utils/lead-query.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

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
