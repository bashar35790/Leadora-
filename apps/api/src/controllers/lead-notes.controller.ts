import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '@dokanmela/db';
import { createLeadNoteSchema } from '@dokanmela/shared';
import { setAuditContext } from '../middleware/audit-logger.js';
import { AppError } from '../middleware/errorHandler.js';

const leadIdParamSchema = z.object({
  id: z.string().uuid('Lead ID must be a valid UUID'),
});

const noteUserSelect = {
  id: true,
  name: true,
  email: true,
} as const;

async function leadExists(id: string, userId: string): Promise<boolean> {
  const lead = await prisma.lead.findFirst({
    where: { id, createdById: userId },
    select: { id: true },
  });

  return Boolean(lead);
}

export async function listLeadNotes(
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

    if (!(await leadExists(id, userId))) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    const notes = await prisma.leadNote.findMany({
      where: { leadId: id },
      include: { user: { select: noteUserSelect } },
      orderBy: { createdAt: 'desc' },
    });

    res.status(200).json({
      success: true,
      data: { notes },
    });
  } catch (error) {
    next(error);
  }
}

export async function createLeadNote(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { id } = leadIdParamSchema.parse(req.params);
    const input = createLeadNoteSchema.parse(req.body);

    if (!req.user) {
      next(new AppError('Authentication required', 401, 'UNAUTHORIZED'));
      return;
    }

    if (!(await leadExists(id, req.user.id))) {
      next(new AppError('Lead not found', 404, 'LEAD_NOT_FOUND'));
      return;
    }

    const note = await prisma.leadNote.create({
      data: {
        leadId: id,
        userId: req.user.id,
        text: input.text,
      },
      include: { user: { select: noteUserSelect } },
    });

    setAuditContext(res, {
      entityId: id,
      metadata: { noteId: note.id },
    });

    res.status(201).json({
      success: true,
      data: { note },
    });
  } catch (error) {
    next(error);
  }
}
