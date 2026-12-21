import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '@dokanmela/db';
import { AppError } from '../middleware/errorHandler.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

const activityUserSelect = {
  id: true,
  name: true,
  email: true,
} as const;

export async function listLeadActivity(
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
      select: { id: true },
    });

    if (!lead) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    const activities = await prisma.activityLog.findMany({
      where: {
        entityType: 'LEAD',
        entityId: id,
      },
      include: { user: { select: activityUserSelect } },
      orderBy: { createdAt: 'asc' },
    });

    res.status(200).json({
      success: true,
      data: { activities },
    });
  } catch (error) {
    next(error);
  }
}
