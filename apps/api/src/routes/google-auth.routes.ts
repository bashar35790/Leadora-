import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import {
  googleLoginInit,
  googleLoginCallback,
  googleAuthExchange,
} from '../controllers/google-auth.controller.js';

export const googleAuthRouter: ExpressRouter = Router();

// Initialize Google OAuth flow - returns auth URL
googleAuthRouter.get('/init', googleLoginInit);

// OAuth callback endpoint (redirects to frontend dashboard)
googleAuthRouter.get('/callback', googleLoginCallback);

// Exchange authorization code for tokens (for frontend-initiated flow)
googleAuthRouter.post('/exchange', googleAuthExchange);
