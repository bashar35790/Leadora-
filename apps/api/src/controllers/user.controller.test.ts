import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { Role } from '@dokanmela/shared';
import { authUserLookupMock } from '../test/mock-auth.js';

vi.mock('@dokanmela/db', () => ({
  prisma: {
    user: {
      findMany: vi.fn(),
      findUnique: authUserLookupMock(),
      create: vi.fn(),
    },
  },
}));

import { prisma } from '@dokanmela/db';
import { createApp } from '../server.js';
import { AUTH_COOKIE_NAME, signAuthToken } from '../services/auth.service.js';

const findMany = vi.mocked(prisma.user.findMany);
const create = vi.mocked(prisma.user.create);

function authCookie(role: Role): string {
  const token = signAuthToken({
    id: role === Role.ADMIN ? 'admin-1' : 'member-1',
    email:
      role === Role.ADMIN ? 'admin@dokanmela.local' : 'member@dokanmela.local',
    name: role === Role.ADMIN ? 'Admin' : 'Member',
    role,
  });

  return `${AUTH_COOKIE_NAME}=${token}`;
}

const validPayload = {
  name: 'New Member',
  email: 'new.member@dokanmela.local',
  password: 'strong-password-123',
  role: Role.MEMBER,
};

describe('User management routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await request(createApp()).get('/api/v1/users');

    expect(res.status).toBe(401);
  });

  it('rejects MEMBER access to the user list with 403', async () => {
    const res = await request(createApp())
      .get('/api/v1/users')
      .set('Cookie', authCookie(Role.MEMBER));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(findMany).not.toHaveBeenCalled();
  });

  it('allows ADMIN to list users without exposing password hashes', async () => {
    findMany.mockResolvedValue([
      {
        id: 'admin-1',
        email: 'admin@dokanmela.local',
        name: 'Admin',
        role: Role.ADMIN,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ] as never);

    const res = await request(createApp())
      .get('/api/v1/users')
      .set('Cookie', authCookie(Role.ADMIN));

    expect(res.status).toBe(200);
    expect(res.body.data.users).toHaveLength(1);
    expect(res.body.data.users[0].passwordHash).toBeUndefined();
  });

  it('rejects MEMBER user creation with 403', async () => {
    const res = await request(createApp())
      .post('/api/v1/users')
      .set('Cookie', authCookie(Role.MEMBER))
      .send(validPayload);

    expect(res.status).toBe(403);
    expect(create).not.toHaveBeenCalled();
  });

  it('allows ADMIN to create a user with a hashed password', async () => {
    create.mockResolvedValue({
      id: 'user-2',
      email: validPayload.email,
      name: validPayload.name,
      role: validPayload.role,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const res = await request(createApp())
      .post('/api/v1/users')
      .set('Cookie', authCookie(Role.ADMIN))
      .send(validPayload);

    expect(res.status).toBe(201);
    expect(res.body.data.user.email).toBe(validPayload.email);
    expect(res.body.data.user.passwordHash).toBeUndefined();

    const createArgs = create.mock.calls[0][0] as {
      data: { passwordHash: string };
    };
    expect(createArgs.data.passwordHash).not.toBe(validPayload.password);
    expect(
      await bcrypt.compare(validPayload.password, createArgs.data.passwordHash)
    ).toBe(true);
  });

  it('returns 409 when the email is already registered', async () => {
    create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
    );

    const res = await request(createApp())
      .post('/api/v1/users')
      .set('Cookie', authCookie(Role.ADMIN))
      .send(validPayload);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('returns 400 for invalid payloads', async () => {
    const res = await request(createApp())
      .post('/api/v1/users')
      .set('Cookie', authCookie(Role.ADMIN))
      .send({ name: 'A', email: 'not-an-email', password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(create).not.toHaveBeenCalled();
  });
});
