'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  createUserSchema,
  Role,
  type CreateUserInput,
  type UserDto,
} from '@dokanmela/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Eye,
  EyeOff,
  Loader2,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiClient, isApiError } from '@/lib/api-client';

type CreateUserFormValues = z.input<typeof createUserSchema>;

interface CreateUserResponse {
  user: UserDto;
}

interface CreateUserDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CreateUserDialog({
  open,
  onOpenChange,
}: CreateUserDialogProps) {
  const queryClient = useQueryClient();
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CreateUserFormValues, unknown, CreateUserInput>({
    resolver: zodResolver(createUserSchema),
    defaultValues: {
      name: '',
      email: '',
      password: '',
      role: Role.MEMBER,
    },
  });

  const createMutation = useMutation({
    mutationFn: (payload: CreateUserInput) =>
      apiClient.post<CreateUserResponse, CreateUserInput>('/users', payload),
    onSuccess: response => {
      toast.success(`${response.user.name} was added to the workspace`);
      void queryClient.invalidateQueries({ queryKey: ['users'] });
      reset();
      onOpenChange(false);
    },
    onError: error => {
      toast.error(
        isApiError(error) ? error.message : 'Failed to create the user'
      );
    },
  });

  useEffect(() => {
    if (!open) {
      reset();
      setShowPassword(false);
    }
  }, [open, reset]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !createMutation.isPending) {
        onOpenChange(false);
      }
    }

    window.addEventListener('keydown', handleEscape);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleEscape);
    };
  }, [open, createMutation.isPending, onOpenChange]);

  if (!open) {
    return null;
  }

  function handleClose() {
    if (!createMutation.isPending) {
      onOpenChange(false);
    }
  }

  function onSubmit(values: CreateUserInput) {
    createMutation.mutate({
      ...values,
      name: values.name.trim(),
      email: values.email.trim(),
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-user-title"
        aria-describedby="create-user-description"
        onClick={event => event.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-surface-card shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] p-5">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <UserPlus className="h-4 w-4" />
              </span>
              <h2
                id="create-user-title"
                className="text-base font-semibold text-white"
              >
                Add Team Member
              </h2>
            </div>
            <p
              id="create-user-description"
              className="mt-1.5 text-xs leading-relaxed text-muted-foreground"
            >
              Create a workspace account. Public self-registration is disabled;
              only administrators can add users.
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit(onSubmit)}
          className="space-y-4 p-5"
          noValidate
        >
          <div className="space-y-1.5">
            <label
              htmlFor="new-user-name"
              className="block text-xs font-medium text-[#d4d8d5]"
            >
              Full Name
            </label>
            <Input
              id="new-user-name"
              autoComplete="name"
              placeholder="e.g. Rifat Hossain"
              aria-invalid={Boolean(errors.name)}
              {...register('name')}
            />
            {errors.name ? (
              <p className="text-xs text-[#f87171]">{errors.name.message}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="new-user-email"
              className="block text-xs font-medium text-[#d4d8d5]"
            >
              Work Email
            </label>
            <Input
              id="new-user-email"
              type="email"
              autoComplete="email"
              placeholder="member@dokanmela.local"
              aria-invalid={Boolean(errors.email)}
              {...register('email')}
            />
            {errors.email ? (
              <p className="text-xs text-[#f87171]">{errors.email.message}</p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="new-user-password"
                className="block text-xs font-medium text-[#d4d8d5]"
              >
                Temporary Password
              </label>
              <div className="relative">
                <Input
                  id="new-user-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Min. 8 characters"
                  className="pr-10"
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
                <p className="text-xs text-[#f87171]">
                  {errors.password.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="new-user-role"
                className="block text-xs font-medium text-[#d4d8d5]"
              >
                Role
              </label>
              <select
                id="new-user-role"
                aria-invalid={Boolean(errors.role)}
                className="h-10 w-full rounded-xl border border-white/10 bg-[#141615] px-3 text-sm text-foreground focus-visible:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30"
                {...register('role')}
              >
                <option value={Role.MEMBER}>Member</option>
                <option value={Role.ADMIN}>Administrator</option>
              </select>
              {errors.role ? (
                <p className="text-xs text-[#f87171]">{errors.role.message}</p>
              ) : null}
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-[#151716] px-3 py-2.5 text-[11px] text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            <span>
              Members can qualify leads, update statuses, add notes, and trigger
              exports. Administrators additionally manage users and app
              settings.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              onClick={handleClose}
              disabled={createMutation.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating...
                </>
              ) : (
                <>
                  <UserPlus className="h-4 w-4" />
                  Create User
                </>
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
