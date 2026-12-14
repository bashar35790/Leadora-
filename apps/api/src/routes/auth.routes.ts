import { Router } from 'express';
import type { Router as ExpressRouter } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { loginRateLimiter } from '../middleware/rateLimiter.js';
import { login, logout, me, register } from '../controllers/auth.controller.js';

export const authRouter: ExpressRouter = Router();

authRouter.post('/login', loginRateLimiter, login);
authRouter.post('/register', loginRateLimiter, register);
authRouter.post('/logout', logout);
authRouter.get('/me', requireAuth, me);
