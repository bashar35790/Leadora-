import bcrypt from 'bcryptjs';
import jwt, { JwtPayload, SignOptions } from 'jsonwebtoken';
import type { CookieOptions } from 'express';
import { prisma } from '@dokanmela/db';
import { Role } from '@dokanmela/shared';
import { env } from '../config/env.js';

export const AUTH_COOKIE_NAME = 'dokanmela_token';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface AuthTokenPayload extends JwtPayload {
  sub: string;
  email: string;
  name: string;
  role: Role;
}

const DEFAULT_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function durationToMs(value: string): number {
  const match = /^(\d+)\s*(ms|s|m|h|d|w)?$/i.exec(value.trim());
  if (!match) {
    return DEFAULT_TOKEN_TTL_MS;
  }

  const amount = Number(match[1]);
  const unit = (match[2] || 'ms').toLowerCase();

  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000,
  };

  return amount * (multipliers[unit] ?? 1);
}

function getCookieDomain(): string | undefined {
  // In development, use 'localhost' (no port) so cookie works across ports 3000 and 5000
  // In production, use the actual domain (undefined lets browser set it from request host)
  if (env.NODE_ENV === 'development') {
    return 'localhost';
  }
  return undefined;
}

export function getAuthCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/',
    domain: getCookieDomain(),
    maxAge: durationToMs(env.JWT_EXPIRES_IN),
  };
}

export function getClearCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.NODE_ENV === 'production',
    path: '/',
    domain: getCookieDomain(),
  };
}

export function signAuthToken(user: AuthUser): string {
  const payload = {
    email: user.email,
    name: user.name,
    role: user.role,
  };

  return jwt.sign(payload, env.JWT_SECRET, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export function verifyAuthToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, {
      algorithms: ['HS256'],
    });

    if (
      typeof decoded === 'string' ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.name !== 'string' ||
      (decoded.role !== Role.ADMIN && decoded.role !== Role.MEMBER)
    ) {
      return null;
    }

    return {
      id: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

export async function validateCredentials(
  email: string,
  password: string
): Promise<AuthUser | null> {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
  });

  if (!user) {
    return null;
  }

  const passwordMatches = await bcrypt.compare(password, user.passwordHash);
  if (!passwordMatches) {
    return null;
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role as Role,
  };
}
