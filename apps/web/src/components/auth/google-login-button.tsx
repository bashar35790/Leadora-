'use client';

import { Loader2, Mail } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { apiClient, isApiError } from '@/lib/api-client';

const OAUTH_STATE_STORAGE_KEY = 'google_oauth_state';
const OAUTH_NEXT_STORAGE_KEY = 'google_oauth_next';

export function GoogleLoginButton({
  label = 'Continue with Google',
}: {
  label?: string;
}) {
  const searchParams = useSearchParams();
  const [isLoading, setIsLoading] = useState(false);

  async function handleGoogleLogin() {
    setIsLoading(true);

    try {
      const redirectUri = `${window.location.origin}/auth/google/callback`;
      const response = await apiClient.get<{
        authUrl: string;
        state: string;
      }>('/auth/google/init', {
        query: { redirectUri },
        redirectOnUnauthorized: false,
      });

      sessionStorage.setItem(OAUTH_STATE_STORAGE_KEY, response.state);

      const next = searchParams.get('next');
      if (next && next.startsWith('/') && !next.startsWith('//')) {
        sessionStorage.setItem(OAUTH_NEXT_STORAGE_KEY, next);
      } else {
        sessionStorage.removeItem(OAUTH_NEXT_STORAGE_KEY);
      }

      window.location.assign(response.authUrl);
    } catch (error) {
      const message = isApiError(error)
        ? error.message
        : 'Unable to initiate Google login. Please try again.';
      toast.error(message);
      setIsLoading(false);
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full gap-2"
      onClick={handleGoogleLogin}
      disabled={isLoading}
    >
      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        <Mail className="h-4 w-4" />
      )}
      <span>{isLoading ? 'Redirecting to Google...' : label}</span>
    </Button>
  );
}
