import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '@dokanmela/db';
import { AppError } from '../middleware/errorHandler.js';
import { enqueueQualificationJob } from '../queues/index.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

const qualifyLeadBodySchema = z.object({
  outreachLanguage: z.enum(['bn', 'en']).optional(),
  force: z.boolean().optional(),
});

/**
 * POST /api/v1/leads/:id/qualify
 *
 * Queues an asynchronous re-qualification and score recalculation for a lead.
 * The worker rebuilds the public evidence, calls the AI provider, and persists
 * the validated insight and deterministic score.
 */
export async function qualifyLead(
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
    const input = qualifyLeadBodySchema.parse(req.body ?? {});

    const lead = await prisma.lead.findFirst({
      where: { id, createdById: userId },
      select: { id: true },
    });

    if (!lead) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    const { jobId, status } = await enqueueQualificationJob({
      leadId: lead.id,
      outreachLanguage: input.outreachLanguage,
      force: input.force,
      requestedBy: req.user?.id ?? null,
    });

    res.status(202).json({
      success: true,
      data: {
        jobId,
        status,
      },
    });
  } catch (error) {
    next(error);
  }
}
