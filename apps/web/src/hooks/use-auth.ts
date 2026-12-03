'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { Role } from '@dokanmela/shared';
import { apiClient, isApiError } from '@/lib/api-client';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export const AUTH_QUERY_KEY = ['auth', 'me'] as const;

export function useAuth() {
  const router = useRouter();
  const queryClient = useQueryClient();

  const {
    data: user,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<AuthUser | null>({
    queryKey: AUTH_QUERY_KEY,
    queryFn: async () => {
      try {
        const result = await apiClient.get<{ user: AuthUser }>('/auth/me', {
          redirectOnUnauthorized: false,
        });
        return result.user;
      } catch (err) {
        if (isApiError(err) && err.status === 401) {
          return null;
        }
        throw err;
      }
    },
    staleTime: 60 * 1000,
    retry: false,
  });

  const logoutMutation = useMutation({
    mutationFn: () =>
      apiClient.post<{ message: string }>(
        '/auth/logout',
        {},
        { redirectOnUnauthorized: false }
      ),
    onSettled: () => {
      queryClient.setQueryData(AUTH_QUERY_KEY, null);
      queryClient.clear();
      router.replace('/login');
      router.refresh();
    },
  });

  return {
    user: user ?? null,
    isLoading,
    isError,
    error,
    isAuthenticated: Boolean(user),
    isAdmin: user?.role === Role.ADMIN,
    logout: logoutMutation.mutateAsync,
    isLoggingOut: logoutMutation.isPending,
    refetch,
  };
}
