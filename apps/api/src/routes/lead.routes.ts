import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getLead, listLeads } from '../controllers/lead.controller.js';

export const leadRouter: ExpressRouter = Router();

leadRouter.use(requireAuth);

leadRouter.get('/', listLeads);
leadRouter.get('/:id', getLead);
