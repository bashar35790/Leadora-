'use client';

import type { UserDto } from '@dokanmela/shared';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { CreateUserDialog } from '@/components/users/create-user-dialog';
import { UserTable } from '@/components/users/user-table';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/hooks/use-auth';
import { apiClient, isApiError } from '@/lib/api-client';

interface UsersApiResponse {
  users: UserDto[];
}

export default function UsersPage() {
  const { user, isAdmin, isLoading: isAuthLoading } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);

  const usersQuery = useQuery<UsersApiResponse>({
    queryKey: ['users'],
    queryFn: () => apiClient.get<UsersApiResponse>('/users'),
    enabled: isAdmin,
  });

  if (isAuthLoading) {
    return (
      <div className="h-96 animate-pulse rounded-2xl bg-surface-card" />
    );
  }

  if (!isAdmin) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#381a1c] text-[#f87171]">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="max-w-sm space-y-1">
            <p className="text-sm font-semibold text-white">
              Administrator access required
            </p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Only workspace administrators can view and create user accounts.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {usersQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#522327] bg-[#381a1c]/70 px-4 py-3 text-xs text-[#fca5a5]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-[#f87171]" />
            <span>
              {isApiError(usersQuery.error)
                ? usersQuery.error.message
                : 'Failed to load workspace users.'}
            </span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void usersQuery.refetch()}
          >
            Retry
          </Button>
        </div>
      ) : null}

      <UserTable
        users={usersQuery.data?.users ?? []}
        isLoading={usersQuery.isLoading}
        currentUserId={user?.id}
        onAddUser={() => setDialogOpen(true)}
      />

      <CreateUserDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </div>
  );
}
