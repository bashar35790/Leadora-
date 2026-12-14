import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { auditLog } from '../middleware/audit-logger.js';
import { createUser, listUsers } from '../controllers/user.controller.js';

export const userRouter: ExpressRouter = Router();

userRouter.use(requireAuth, requireAdmin);
userRouter.use(auditLog);

userRouter.get('/', listUsers);
userRouter.post('/', createUser);
