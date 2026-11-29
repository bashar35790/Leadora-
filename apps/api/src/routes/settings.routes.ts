import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import {
  getAppSettings,
  getSettingsStatus,
  testSheetsConnection,
  updateAppSettings,
} from '../controllers/settings.controller.js';

export const settingsRouter: ExpressRouter = Router();

settingsRouter.use(requireAuth);

settingsRouter.get('/status', getSettingsStatus);
settingsRouter.get('/app', getAppSettings);
settingsRouter.put('/app', requireAdmin, updateAppSettings);
settingsRouter.post('/sheets/test', testSheetsConnection);
