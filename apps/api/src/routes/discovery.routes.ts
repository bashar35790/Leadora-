import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { Role } from '@dokanmela/shared';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  auditLog,
} from '../middleware/audit-logger.js';
import {
  createDiscoverySearchJob,
  getDiscoverySearchJob,
  listDiscoverySearchJobs,
} from '../controllers/discovery.controller.js';
import { retryDiscoverySearchJob } from '../controllers/discovery-retry.controller.js';

export const discoveryRouter: ExpressRouter = Router();

discoveryRouter.use(requireAuth);
discoveryRouter.use(requireRole(Role.MEMBER, Role.ADMIN));

discoveryRouter.post('/search', createDiscoverySearchJob);
discoveryRouter.get('/jobs', listDiscoverySearchJobs);
discoveryRouter.get('/jobs/:id', getDiscoverySearchJob);
discoveryRouter.post(
  '/jobs/:id/retry',
  auditLog({
    action: AUDIT_ACTIONS.DISCOVERY_JOB_RETRIED,
    entityType: AUDIT_ENTITY_TYPES.SEARCH_JOB,
  }),
  retryDiscoverySearchJob
);
