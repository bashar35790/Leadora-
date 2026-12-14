import { jwtVerify } from 'jose/jwt/verify';
import { NextResponse, type NextRequest } from 'next/server';

export const AUTH_COOKIE_NAME = 'dokanmela_token';

const PROTECTED_PREFIXES = [
  '/dashboard',
  '/discovery',
  '/leads',
  '/settings',
  '/users',
  '/jobs',
];
const ADMIN_PREFIXES = ['/users'];

interface SessionClaims {
  sub: string;
  email: string;
  name: string;
  role: 'ADMIN' | 'MEMBER';
}

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some(
    prefix => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export async function verifySessionToken(
  token: string,
  secret = process.env.JWT_SECRET
): Promise<SessionClaims | null> {
  if (!token || !secret) {
    return null;
  }

  try {
    const encodedSecret = new TextEncoder().encode(secret);
    const { payload } = await jwtVerify(token, encodedSecret, {
      algorithms: ['HS256'],
    });

    if (
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.name !== 'string' ||
      (payload.role !== 'ADMIN' && payload.role !== 'MEMBER')
    ) {
      return null;
    }

    return {
      sub: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
    };
  } catch {
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;

  if (matchesPrefix(pathname, PROTECTED_PREFIXES)) {
    const session = token ? await verifySessionToken(token) : null;

    if (!session) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('next', pathname);
      const response = NextResponse.redirect(loginUrl);
      if (token) {
        response.cookies.delete(AUTH_COOKIE_NAME);
      }
      return response;
    }

    if (matchesPrefix(pathname, ADMIN_PREFIXES) && session.role !== 'ADMIN') {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }

    return NextResponse.next();
  }

  if ((pathname === '/login' || pathname === '/register') && token) {
    const session = await verifySessionToken(token);
    if (session) {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/login',
    '/register',
    '/dashboard',
    '/dashboard/:path*',
    '/discovery',
    '/discovery/:path*',
    '/leads',
    '/leads/:path*',
    '/settings',
    '/settings/:path*',
    '/users',
    '/users/:path*',
    '/jobs',
    '/jobs/:path*',
  ],
};
