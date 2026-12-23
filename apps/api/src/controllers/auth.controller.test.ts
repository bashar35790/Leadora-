import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import { Role } from '@dokanmela/shared';

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  createUser: vi.fn(),
  hash: vi.fn(async (pw: string) => `hashed:${pw}`),
  compare: vi.fn(),
  exchangeCodeForTokens: vi.fn(),
  fetchGoogleUserInfo: vi.fn(),
  generateAuthUrl: vi.fn(),
}));

vi.mock('@dokanmela/db', async importOriginal => {
  const actual = await importOriginal<typeof import('@dokanmela/db')>();
  return {
    ...actual,
    prisma: {
      user: {
        findUnique: mocks.findUser,
        create: mocks.createUser,
      },
    },
  };
});

vi.mock('bcryptjs', () => ({
  default: {
    hash: mocks.hash,
    compare: mocks.compare,
  },
  hash: mocks.hash,
  compare: mocks.compare,
}));

vi.mock('../services/google-auth.service.js', () => ({
  exchangeCodeForTokens: mocks.exchangeCodeForTokens,
  fetchGoogleUserInfo: mocks.fetchGoogleUserInfo,
  generateAuthUrl: mocks.generateAuthUrl,
  findOrCreateUserFromGoogle: vi.fn(
    async (info: { email: string; name: string }) => ({
      id: 'google-user-1',
      email: info.email.toLowerCase(),
      name: info.name,
      role: Role.MEMBER,
    })
  ),
}));

import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';

describe('Auth registration and Google OAuth endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('POST /api/v1/auth/register', () => {
    it('creates a MEMBER user, sets the auth cookie, and never elevates role', async () => {
      mocks.createUser.mockResolvedValue({
        id: 'u-new-1',
        email: 'member@dokanmela.local',
        name: 'New Member',
        role: Role.MEMBER,
      });

      const res = await request(createApp())
        .post('/api/v1/auth/register')
        .send({
          name: 'New Member',
          email: 'Member@DokanMela.local',
          password: 'securepassword123',
          role: Role.ADMIN,
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.user).toEqual({
        id: 'u-new-1',
        email: 'member@dokanmela.local',
        name: 'New Member',
        role: Role.MEMBER,
      });
      expect(mocks.createUser).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: 'member@dokanmela.local',
            role: Role.MEMBER,
          }),
        })
      );
      const setCookies = res.headers['set-cookie'];
      expect(
        Array.isArray(setCookies) &&
          setCookies.some((c: string) => c.startsWith(`${AUTH_COOKIE_NAME}=`))
      ).toBe(true);
    });

    it('returns 409 when the email is already registered', async () => {
      mocks.createUser.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
      );

      const res = await request(createApp())
        .post('/api/v1/auth/register')
        .send({
          name: 'Existing User',
          email: 'existing@dokanmela.local',
          password: 'securepassword123',
        });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
    });

    it('validates registration fields with 400', async () => {
      const res = await request(createApp())
        .post('/api/v1/auth/register')
        .send({
          name: 'A',
          email: 'not-an-email',
          password: 'short',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(mocks.createUser).not.toHaveBeenCalled();
    });
  });

  describe('GET /api/v1/auth/me session validation', () => {
    function authCookieFor(id: string): string {
      const token = signAuthToken({
        id,
        email: 'stale@dokanmela.local',
        name: 'Stale User',
        role: Role.MEMBER,
      });
      return `${AUTH_COOKIE_NAME}=${token}`;
    }

    it('returns the fresh database user for a valid session', async () => {
      mocks.findUser.mockResolvedValue({
        id: 'user-1',
        email: 'fresh@dokanmela.local',
        name: 'Fresh Name',
        role: Role.ADMIN,
      });

      const res = await request(createApp())
        .get('/api/v1/auth/me')
        .set('Cookie', authCookieFor('user-1'));

      expect(res.status).toBe(200);
      expect(res.body.data.user).toEqual({
        id: 'user-1',
        email: 'fresh@dokanmela.local',
        name: 'Fresh Name',
        role: Role.ADMIN,
      });
    });

    it('rejects a JWT whose user no longer exists and clears the cookie', async () => {
      mocks.findUser.mockResolvedValue(null);

      const res = await request(createApp())
        .get('/api/v1/auth/me')
        .set('Cookie', authCookieFor('deleted-user-id'));

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHORIZED');
      const setCookies = res.headers['set-cookie'];
      expect(
        Array.isArray(setCookies) &&
          setCookies.some((c: string) => c.startsWith(`${AUTH_COOKIE_NAME}=;`))
      ).toBe(true);
    });
  });

  describe('Google OAuth endpoints', () => {
    it('issues authUrl and cryptographic state + cookie from /auth/google/init', async () => {
      mocks.generateAuthUrl.mockImplementation(
        (redirectUri: string, state: string) =>
          `https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`
      );

      const res = await request(createApp()).get(
        '/api/v1/auth/google/init?redirectUri=http%3A%2F%2Flocalhost%3A3000%2Fauth%2Fgoogle%2Fcallback'
      );

      expect(res.status).toBe(200);
      expect(res.body.data.state).toMatch(/^[a-f0-9]{64}$/);
      expect(res.body.data.authUrl).toContain(res.body.data.state);
      const setCookies = res.headers['set-cookie'];
      expect(
        Array.isArray(setCookies) &&
          setCookies.some((c: string) => c.startsWith('google_oauth_state='))
      ).toBe(true);
    });

    it('rejects disallowed redirect URIs with 400', async () => {
      const res = await request(createApp()).get(
        '/api/v1/auth/google/init?redirectUri=https%3A%2F%2Fevil.example%2Fauth%2Fgoogle%2Fcallback'
      );

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_REDIRECT_URI');
    });

    it('exchanges code for session cookie when state matches cookie', async () => {
      mocks.exchangeCodeForTokens.mockResolvedValue({
        accessToken: 'google-access-token',
        idToken: 'google-id-token',
      });
      mocks.fetchGoogleUserInfo.mockResolvedValue({
        sub: 'g-123',
        email: 'OAuth.User@DokanMela.local',
        name: 'OAuth User',
        email_verified: true,
      });

      const res = await request(createApp())
        .post('/api/v1/auth/google/exchange')
        .set('Cookie', 'google_oauth_state=valid-state-token')
        .send({
          code: 'auth-code-123',
          redirectUri: 'http://localhost:3000/auth/google/callback',
          state: 'valid-state-token',
        });

      expect(res.status).toBe(200);
      expect(res.body.data.user).toEqual({
        id: 'google-user-1',
        email: 'oauth.user@dokanmela.local',
        name: 'OAuth User',
        role: Role.MEMBER,
      });
      const setCookies = res.headers['set-cookie'];
      expect(
        Array.isArray(setCookies) &&
          setCookies.some((c: string) => c.startsWith(`${AUTH_COOKIE_NAME}=`))
      ).toBe(true);
    });

    it('rejects mismatched OAuth state cookies with 400', async () => {
      const res = await request(createApp())
        .post('/api/v1/auth/google/exchange')
        .set('Cookie', 'google_oauth_state=expected-state')
        .send({
          code: 'auth-code-123',
          redirectUri: 'http://localhost:3000/auth/google/callback',
          state: 'wrong-state',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_OAUTH_STATE');
    });
  });
});
