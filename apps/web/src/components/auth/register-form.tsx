'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerSchema, type RegisterInput } from '@dokanmela/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  User,
} from 'lucide-react';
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
  if (nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')) {
    return nextParam;
  }
  return '/dashboard';
}

export function RegisterForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      name: '',
      email: '',
      password: '',
    },
  });

  async function onSubmit(values: RegisterInput) {
    setServerError(null);

    try {
      const response = await apiClient.post<{ user: AuthUser }, RegisterInput>(
        '/auth/register',
        values,
        { redirectOnUnauthorized: false }
      );

      queryClient.clear();
      queryClient.setQueryData(AUTH_QUERY_KEY, response.user);
      toast.success(
        `Welcome, ${response.user.name}! Your account has been created.`
      );

      const redirectTarget = resolveSafeRedirect(searchParams.get('next'));
      router.replace(redirectTarget);
      router.refresh();
    } catch (error) {
      const message = isApiError(error)
        ? error.message
        : 'Unable to create account right now. Please try again.';
      setServerError(message);
      toast.error(message);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
      {serverError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#522327] bg-[#381a1c]/80 px-3.5 py-3 text-xs text-[#fca5a5]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#f87171]" />
          <span>{serverError}</span>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label
          htmlFor="name"
          className="block text-xs font-medium text-[#d4d8d5]"
        >
          Full Name
        </label>
        <div className="relative">
          <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="name"
            type="text"
            autoComplete="name"
            placeholder="Your full name"
            className="pl-10"
            aria-invalid={Boolean(errors.name)}
            {...register('name')}
          />
        </div>
        {errors.name ? (
          <p className="text-xs text-[#f87171]">{errors.name.message}</p>
        ) : null}
      </div>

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
            placeholder="you@company.com"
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
            autoComplete="new-password"
            placeholder="At least 8 characters"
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

      <GoogleLoginButton label="Sign up with Google" />

      <Button type="submit" className="mt-2 w-full" disabled={isSubmitting}>
        {isSubmitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Creating Account...
          </>
        ) : (
          'Create Account'
        )}
      </Button>
    </form>
  );
}
