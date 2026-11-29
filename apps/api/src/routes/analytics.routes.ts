import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getAnalyticsOverview } from '../controllers/analytics.controller.js';

export const analyticsRouter: ExpressRouter = Router();

analyticsRouter.use(requireAuth);

analyticsRouter.get('/overview', getAnalyticsOverview);
