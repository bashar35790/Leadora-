import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { Role } from '@dokanmela/shared';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  auditLog,
} from '../middleware/audit-logger.js';
import {
  deleteAllLeads,
  deleteLead,
  getLead,
  listLeads,
} from '../controllers/lead.controller.js';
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

leadRouter.get('/', listLeads);
leadRouter.delete(
  '/',
  auditLog({
    action: AUDIT_ACTIONS.LEAD_DELETED,
    entityType: AUDIT_ENTITY_TYPES.LEAD,
  }),
  deleteAllLeads
);
leadRouter.patch(
  '/bulk',
  auditLog({
    action: AUDIT_ACTIONS.LEAD_STATUS_UPDATED,
    entityType: AUDIT_ENTITY_TYPES.LEAD,
  }),
  bulkUpdateLeadStatus
);
leadRouter.get('/:id/notes', listLeadNotes);
leadRouter.post(
  '/:id/notes',
  auditLog({
    action: AUDIT_ACTIONS.LEAD_NOTE_CREATED,
    entityType: AUDIT_ENTITY_TYPES.LEAD,
  }),
  createLeadNote
);
leadRouter.get('/:id/activity', listLeadActivity);
leadRouter.post(
  '/:id/qualify',
  requireRole(Role.MEMBER, Role.ADMIN),
  qualifyLead
);
leadRouter.patch(
  '/:id',
  auditLog({
    action: AUDIT_ACTIONS.LEAD_STATUS_UPDATED,
    entityType: AUDIT_ENTITY_TYPES.LEAD,
  }),
  updateLeadStatus
);
leadRouter.delete(
  '/:id',
  auditLog({
    action: AUDIT_ACTIONS.LEAD_DELETED,
    entityType: AUDIT_ENTITY_TYPES.LEAD,
  }),
  deleteLead
);
leadRouter.get('/:id', getLead);
