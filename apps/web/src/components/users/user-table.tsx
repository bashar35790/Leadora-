import { Role, type UserDto } from '@dokanmela/shared';
import { ShieldCheck, UserPlus, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

interface UserTableProps {
  users: UserDto[];
  isLoading: boolean;
  currentUserId?: string;
  onAddUser: () => void;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return 'DM';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

function formatJoined(value: UserDto['createdAt']): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function UserTable({
  users,
  isLoading,
  currentUserId,
  onAddUser,
}: UserTableProps) {
  const adminCount = users.filter(user => user.role === Role.ADMIN).length;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 space-y-0 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-surface-elevated text-primary">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <CardTitle>Workspace Accounts</CardTitle>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {users.length} {users.length === 1 ? 'user' : 'users'} ·{' '}
              {adminCount} {adminCount === 1 ? 'administrator' : 'administrators'}
            </p>
          </div>
        </div>

        <Button type="button" size="sm" onClick={onAddUser}>
          <UserPlus className="h-3.5 w-3.5" />
          Add User
        </Button>
      </CardHeader>

      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Joined</TableHead>
            </TableRow>
          </TableHeader>

          <TableBody>
            {isLoading ? (
              Array.from({ length: 4 }).map((_, index) => (
                <TableRow key={`skeleton-${index}`}>
                  <TableCell colSpan={3}>
                    <div className="h-8 w-full animate-pulse rounded-lg bg-surface-elevated/60" />
                  </TableCell>
                </TableRow>
              ))
            ) : users.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={3}
                  className="py-12 text-center text-xs text-muted-foreground"
                >
                  No accounts yet. Use “Add User” to invite the first team
                  member.
                </TableCell>
              </TableRow>
            ) : (
              users.map(user => {
                const isAdmin = user.role === Role.ADMIN;
                const isSelf = user.id === currentUserId;

                return (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-elevated text-[11px] font-semibold text-white">
                          {getInitials(user.name)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium text-white">
                              {user.name}
                            </span>
                            {isSelf ? (
                              <Badge variant="outline" className="text-[10px]">
                                You
                              </Badge>
                            ) : null}
                          </div>
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {user.email}
                          </span>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={isAdmin ? 'default' : 'secondary'}>
                        {isAdmin ? (
                          <ShieldCheck className="h-3 w-3" />
                        ) : null}
                        {isAdmin ? 'Administrator' : 'Member'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs tabular-nums text-[#d4d8d5]">
                      {formatJoined(user.createdAt)}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
