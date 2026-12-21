import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '@dokanmela/db';
import {
  bulkUpdateLeadStatusSchema,
  updateLeadStatusSchema,
} from '@dokanmela/shared';
import { setAuditContext } from '../middleware/audit-logger.js';
import { AppError } from '../middleware/errorHandler.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

function isPrismaRecordNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2025'
  );
}

export async function updateLeadStatus(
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
    const input = updateLeadStatusSchema.parse(req.body);

    const existing = await prisma.lead.findFirst({
      where: { id, createdById: userId },
      select: { id: true, status: true },
    });

    if (!existing) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    const lead = await prisma.lead.update({
      where: { id },
      data: { status: input.status },
    });

    setAuditContext(res, {
      entityId: lead.id,
      metadata: { from: existing.status, to: input.status },
    });

    res.status(200).json({
      success: true,
      data: { lead },
    });
  } catch (error) {
    if (isPrismaRecordNotFound(error)) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    next(error);
  }
}

export async function bulkUpdateLeadStatus(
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

    const input = bulkUpdateLeadStatusSchema.parse(req.body);
    const leadIds = Array.from(new Set(input.leadIds));

    const existingLeads = await prisma.lead.findMany({
      where: { id: { in: leadIds }, createdById: userId },
      select: { id: true },
    });

    const existingIds = existingLeads.map(lead => lead.id);
    const existingIdSet = new Set(existingIds);
    const missingIds = leadIds.filter(id => !existingIdSet.has(id));

    let updatedCount = 0;

    if (existingIds.length > 0) {
      const result = await prisma.lead.updateMany({
        where: { id: { in: existingIds }, createdById: userId },
        data: { status: input.status },
      });
      updatedCount = result.count;
    }

    setAuditContext(res, {
      entityIds: existingIds,
      metadata: {
        to: input.status,
        bulk: true,
        requestedCount: leadIds.length,
        updatedCount,
      },
    });

    res.status(200).json({
      success: true,
      data: {
        status: input.status,
        requestedCount: leadIds.length,
        updatedCount,
        missingIds,
      },
    });
  } catch (error) {
    next(error);
  }
}
