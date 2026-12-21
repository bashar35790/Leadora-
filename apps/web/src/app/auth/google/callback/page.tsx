'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { AUTH_QUERY_KEY, type AuthUser } from '@/hooks/use-auth';
import { apiClient, isApiError } from '@/lib/api-client';

const OAUTH_STATE_STORAGE_KEY = 'google_oauth_state';
const OAUTH_NEXT_STORAGE_KEY = 'google_oauth_next';

function resolveSafeRedirect(nextParam: string | null): string {
  if (nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')) {
    return nextParam;
  }
  return '/dashboard';
}

function GoogleCallbackContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const queryClient = useQueryClient();

  useEffect(() => {
    let active = true;

    async function handleCallback() {
      const code = searchParams.get('code');
      const error = searchParams.get('error');
      const state = searchParams.get('state');
      const expectedState = sessionStorage.getItem(OAUTH_STATE_STORAGE_KEY);
      sessionStorage.removeItem(OAUTH_STATE_STORAGE_KEY);

      if (error) {
        router.replace(`/login?error=${encodeURIComponent(error)}`);
        return;
      }

      if (!state || !expectedState || expectedState !== state) {
        router.replace(
          `/login?error=${encodeURIComponent('Invalid OAuth state. Please try signing in again.')}`
        );
        return;
      }

      if (!code) {
        router.replace(
          `/login?error=${encodeURIComponent('Authorization code not provided')}`
        );
        return;
      }

      try {
        const redirectUri = `${window.location.origin}/auth/google/callback`;
        const response = await apiClient.post<{ user: AuthUser }>(
          '/auth/google/exchange',
          { code, redirectUri, state },
          { redirectOnUnauthorized: false }
        );

        if (!active) {
          return;
        }

        queryClient.clear();
        queryClient.setQueryData(AUTH_QUERY_KEY, response.user);
        const nextTarget = resolveSafeRedirect(
          sessionStorage.getItem(OAUTH_NEXT_STORAGE_KEY)
        );
        sessionStorage.removeItem(OAUTH_NEXT_STORAGE_KEY);

        router.replace(nextTarget);
        router.refresh();
      } catch (err) {
        if (!active) {
          return;
        }
        const message = isApiError(err)
          ? err.message
          : 'Google login failed. Please try again.';
        router.replace(`/login?error=${encodeURIComponent(message)}`);
      }
    }

    void handleCallback();
    return () => {
      active = false;
    };
  }, [searchParams, router, queryClient]);

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-surface-sidebar px-4 py-12">
      <div className="relative z-10 w-full max-w-md space-y-6">
        <Card className="ai-suggestion-glow border-white/10 shadow-2xl">
          <CardContent className="flex flex-col items-center justify-center px-8 py-12">
            <Loader2 className="mb-4 h-8 w-8 animate-spin text-primary" />
            <h2 className="mb-2 text-lg font-semibold text-white">
              Completing Google Sign-in
            </h2>
            <p className="text-center text-sm text-muted-foreground">
              Please wait while we verify your account...
            </p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

export default function GoogleCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-surface-sidebar" />
      }
    >
      <GoogleCallbackContent />
    </Suspense>
  );
}
