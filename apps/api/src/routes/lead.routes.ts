import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Role } from '@dokanmela/shared';
import { auditLog } from '../middleware/audit-logger.js';
import { getLead, listLeads } from '../controllers/lead.controller.js';
import { qualifyLead } from '../controllers/lead-qualify.controller.js';
import {
  bulkUpdateLeadStatus,
  updateLeadStatus,
} from '../controllers/lead-update.controller.js';
import {
  createLeadNote,
  listLeadNotes,
} from '../controllers/lead-notes.controller.js';
import { listLeadActivity } from '../controllers/lead-activity.controller.js';

export const leadRouter: ExpressRouter = Router();

leadRouter.use(requireAuth);
leadRouter.use(auditLog);

leadRouter.get('/', listLeads);
leadRouter.patch('/bulk', bulkUpdateLeadStatus);
leadRouter.get('/:id/notes', listLeadNotes);
leadRouter.post('/:id/notes', createLeadNote);
leadRouter.get('/:id/activity', listLeadActivity);
leadRouter.post(
  '/:id/qualify',
  requireRole(Role.MEMBER, Role.ADMIN),
  qualifyLead
);
leadRouter.patch('/:id', updateLeadStatus);
leadRouter.get('/:id', getLead);
