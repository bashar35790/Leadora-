import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { Role } from '@dokanmela/shared';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  auditLog,
} from '../middleware/audit-logger.js';
import { exportLeadsCsv } from '../controllers/csv-export.controller.js';
import { exportLeadsToSheets } from '../controllers/sheets-export.controller.js';

export const exportRouter: ExpressRouter = Router();

exportRouter.use(requireAuth);
exportRouter.use(requireRole(Role.MEMBER, Role.ADMIN));

exportRouter.get(
  '/csv',
  auditLog({
    action: AUDIT_ACTIONS.LEADS_EXPORTED,
    entityType: AUDIT_ENTITY_TYPES.EXPORT,
    entityId: () => 'csv-export',
  }),
  exportLeadsCsv
);
exportRouter.post(
  '/sheets',
  auditLog({
    action: AUDIT_ACTIONS.LEADS_EXPORTED,
    entityType: AUDIT_ENTITY_TYPES.EXPORT,
  }),
  exportLeadsToSheets
);
