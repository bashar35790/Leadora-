import { OAuth2Client } from 'google-auth-library';
import { prisma } from '@dokanmela/db';
import { Role } from '@dokanmela/shared';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import type { AuthUser } from './auth.service.js';

const GOOGLE_USERINFO_ENDPOINT =
  'https://www.googleapis.com/oauth2/v3/userinfo';

function createOAuth2Client(redirectUri: string): OAuth2Client {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new AppError(
      'Google OAuth is not configured on this server',
      503,
      'GOOGLE_OAUTH_NOT_CONFIGURED'
    );
  }

  return new OAuth2Client(
    env.GOOGLE_CLIENT_ID,
    env.GOOGLE_CLIENT_SECRET,
    redirectUri
  );
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()
  );
}

export interface GoogleUserInfo {
  sub: string;
  email: string;
  name: string;
  picture?: string;
  email_verified: boolean;
}

export async function exchangeCodeForTokens(
  code: string,
  redirectUri: string
): Promise<{
  accessToken: string;
  idToken: string | null;
}> {
  const client = createOAuth2Client(redirectUri);

  const { tokens } = await client.getToken({
    code,
    redirect_uri: redirectUri,
  });

  if (!tokens.access_token) {
    throw new AppError(
      'Failed to obtain access token from Google',
      502,
      'GOOGLE_TOKEN_EXCHANGE_FAILED'
    );
  }

  return {
    accessToken: tokens.access_token,
    idToken: tokens.id_token ?? null,
  };
}

export async function fetchGoogleUserInfo(
  accessToken: string,
  redirectUri: string
): Promise<GoogleUserInfo> {
  const client = createOAuth2Client(redirectUri);
  client.setCredentials({ access_token: accessToken });

  const response = await client.request<GoogleUserInfo>({
    url: GOOGLE_USERINFO_ENDPOINT,
  });

  return response.data;
}

export async function findOrCreateUserFromGoogle(
  googleUser: GoogleUserInfo
): Promise<AuthUser> {
  const email = googleUser.email.trim().toLowerCase();

  let user = await prisma.user.findUnique({
    where: { email },
  });

  if (user) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role as Role,
    };
  }

  user = await prisma.user.create({
    data: {
      email,
      name: googleUser.name?.trim() || email.split('@')[0],
      // Empty password hash disables password login until explicitly set.
      passwordHash: '',
      role: Role.MEMBER,
    },
  });

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role as Role,
  };
}

export function generateAuthUrl(redirectUri: string, state: string): string {
  const client = createOAuth2Client(redirectUri);

  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    scope: [
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
    state,
  });
}
