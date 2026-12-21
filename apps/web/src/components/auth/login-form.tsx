'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type LoginInput } from '@dokanmela/shared';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Eye, EyeOff, Loader2, Lock, Mail } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AUTH_QUERY_KEY, type AuthUser } from '@/hooks/use-auth';
import { apiClient, isApiError } from '@/lib/api-client';
import { GoogleLoginButton } from './google-login-button';

function resolveSafeRedirect(nextParam: string | null): string {
  if (!nextParam) {
    return '/dashboard';
  }
  // Prevent open redirects by allowing only internal single-slash paths
  if (nextParam.startsWith('/') && !nextParam.startsWith('//')) {
    return nextParam;
  }
  return '/dashboard';
}

export function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const queryError = searchParams.get('error');
  const displayError = serverError ?? queryError;

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  async function onSubmit(values: LoginInput) {
    setServerError(null);

    try {
      const response = await apiClient.post<{ user: AuthUser }, LoginInput>(
        '/auth/login',
        values,
        { redirectOnUnauthorized: false }
      );

      queryClient.clear();
      queryClient.setQueryData(AUTH_QUERY_KEY, response.user);
      toast.success(`Welcome back, ${response.user.name}`);

      const redirectTarget = resolveSafeRedirect(searchParams.get('next'));
      router.replace(redirectTarget);
      router.refresh();
    } catch (error) {
      const message = isApiError(error)
        ? error.message
        : 'Unable to sign in right now. Please try again.';
      setServerError(message);
      toast.error(message);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      {displayError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#522327] bg-[#381a1c]/80 px-3.5 py-3 text-xs text-[#fca5a5]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#f87171]" />
          <span>{displayError}</span>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label
          htmlFor="email"
          className="block text-xs font-medium text-[#d4d8d5]"
        >
          Work Email
        </label>
        <div className="relative">
          <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="admin@dokanmela.local"
            className="pl-10"
            aria-invalid={Boolean(errors.email)}
            {...register('email')}
          />
        </div>
        {errors.email ? (
          <p className="text-xs text-[#f87171]">{errors.email.message}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="password"
          className="block text-xs font-medium text-[#d4d8d5]"
        >
          Password
        </label>
        <div className="relative">
          <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            placeholder="Enter your password"
            className="pl-10 pr-10"
            aria-invalid={Boolean(errors.password)}
            {...register('password')}
          />
          <button
            type="button"
            onClick={() => setShowPassword(prev => !prev)}
            aria-label={showPassword ? 'Hide password' : 'Show password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
          >
            {showPassword ? (
              <EyeOff className="h-4 w-4" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
          </button>
        </div>
        {errors.password ? (
          <p className="text-xs text-[#f87171]">{errors.password.message}</p>
        ) : null}
      </div>

      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-white/10" />
        </div>
        <div className="relative flex justify-center text-xs uppercase text-muted-foreground">
          <span className="bg-surface-card px-2 text-[10px]">
            Or continue with
          </span>
        </div>
      </div>

      <GoogleLoginButton />

      <Button type="submit" className="mt-2 w-full" disabled={isSubmitting}>
        {isSubmitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Signing in...
          </>
        ) : (
          'Sign in to Dashboard'
        )}
      </Button>
    </form>
  );
}
