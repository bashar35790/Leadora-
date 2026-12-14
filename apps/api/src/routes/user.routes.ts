import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
  auditLog,
} from '../middleware/audit-logger.js';
import { createUser, listUsers } from '../controllers/user.controller.js';

export const userRouter: ExpressRouter = Router();

userRouter.use(requireAuth, requireAdmin);

userRouter.get('/', listUsers);
userRouter.post(
  '/',
  auditLog({
    action: AUDIT_ACTIONS.USER_CREATED,
    entityType: AUDIT_ENTITY_TYPES.USER,
  }),
  createUser
);
