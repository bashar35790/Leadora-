'use client';

import {
  Bell,
  ChevronDown,
  ChevronRight,
  LogIn,
  LogOut,
  Menu,
  Search,
  Settings,
  UserCog,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DASHBOARD_NAV_ITEMS,
  isNavItemActive,
} from '@/components/layout/nav-links';
import { useAuth } from '@/hooks/use-auth';

interface BreadcrumbSegment {
  label: string;
  href?: string;
}

function buildBreadcrumbs(pathname: string): {
  title: string;
  segments: BreadcrumbSegment[];
} {
  if (pathname === '/dashboard') {
    return {
      title: 'Welcome Back',
      segments: [
        { label: 'Dashboard', href: '/dashboard' },
        { label: 'Overview' },
      ],
    };
  }

  const matchedNav = DASHBOARD_NAV_ITEMS.find(
    item => item.href !== '/dashboard' && isNavItemActive(pathname, item.href)
  );

  if (!matchedNav) {
    return {
      title: 'Dashboard',
      segments: [{ label: 'Dashboard', href: '/dashboard' }],
    };
  }

  const extraPath = pathname.slice(matchedNav.href.length).replace(/^\/+/, '');
  if (!extraPath) {
    return {
      title: matchedNav.label,
      segments: [
        { label: 'Dashboard', href: '/dashboard' },
        { label: matchedNav.label },
      ],
    };
  }

  return {
    title:
      matchedNav.href === '/leads' ? 'Lead Profile' : `${matchedNav.label}`,
    segments: [
      { label: 'Dashboard', href: '/dashboard' },
      { label: matchedNav.label, href: matchedNav.href },
      { label: extraPath.length > 12 ? 'Details' : extraPath },
    ],
  };
}

function getInitials(name?: string | null): string {
  if (!name) {
    return 'DM';
  }
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

interface HeaderProps {
  onOpenMobileSidebar: () => void;
}

export function Header({ onOpenMobileSidebar }: HeaderProps) {
  const pathname = usePathname();
  const { user, isAuthenticated, isAdmin, logout, isLoggingOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const { title, segments } = buildBreadcrumbs(pathname);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const displayName = user?.name ?? 'Guest Preview';
  const displaySubtitle = user
    ? user.role === 'ADMIN'
      ? 'Administrator'
      : 'Team Member'
    : 'Not signed in';

  return (
    <header className="flex flex-col gap-4 border-b border-white/[0.06] pb-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={onOpenMobileSidebar}
          aria-label="Open navigation menu"
          className="mt-0.5 h-9 w-9 shrink-0 rounded-xl bg-surface-card lg:hidden"
        >
          <Menu className="h-4 w-4" />
        </Button>

        <div>
          <nav
            aria-label="Breadcrumb"
            className="flex items-center gap-1.5 text-xs text-muted-foreground"
          >
            {segments.map((segment, index) => (
              <span
                key={`${segment.label}-${index}`}
                className="inline-flex items-center gap-1.5"
              >
                {index > 0 ? <ChevronRight className="h-3 w-3" /> : null}
                {segment.href ? (
                  <Link
                    href={segment.href}
                    className="transition-colors hover:text-white"
                  >
                    {segment.label}
                  </Link>
                ) : (
                  <span className="text-[#d4d8d5]">{segment.label}</span>
                )}
              </span>
            ))}
          </nav>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-white">
            {user && pathname === '/dashboard'
              ? `Welcome Back, ${user.name}`
              : title}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-3 self-end sm:self-auto">
        <Button
          asChild
          variant="outline"
          size="icon"
          aria-label="Search leads"
          className="h-10 w-10 rounded-full bg-surface-card"
        >
          <Link href="/leads">
            <Search className="h-4 w-4" />
          </Link>
        </Button>

        <Button
          asChild
          variant="outline"
          size="icon"
          aria-label="Search job activity"
          className="relative h-10 w-10 rounded-full bg-surface-card"
        >
          <Link href="/jobs">
            <Bell className="h-4 w-4" />
            <span className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-[#ef4444]" />
          </Link>
        </Button>

        {/* User Dropdown Menu */}
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen(prev => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="flex items-center gap-2.5 rounded-full border border-white/[0.08] bg-surface-card py-1.5 pl-1.5 pr-3 text-left transition-colors hover:border-white/20 hover:bg-surface-elevated"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/20 text-xs font-semibold text-primary">
              {getInitials(user?.name)}
            </div>
            <div className="hidden sm:block">
              <div className="text-xs font-semibold text-white">
                {displayName}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {displaySubtitle}
              </div>
            </div>
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-50 mt-2 w-60 rounded-2xl border border-white/10 bg-popover p-2 shadow-2xl"
            >
              {isAuthenticated && user ? (
                <>
                  <div className="border-b border-white/[0.06] px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-white">
                        {user.name}
                      </span>
                      <Badge variant="secondary" className="text-[10px]">
                        {user.role}
                      </Badge>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {user.email}
                    </p>
                  </div>

                  <div className="py-1">
                    <Link
                      href="/settings"
                      role="menuitem"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#d4d8d5] transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      <Settings className="h-3.5 w-3.5 text-muted-foreground" />
                      Settings
                    </Link>

                    {isAdmin ? (
                      <Link
                        href="/users"
                        role="menuitem"
                        onClick={() => setMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#d4d8d5] transition-colors hover:bg-white/[0.06] hover:text-white"
                      >
                        <UserCog className="h-3.5 w-3.5 text-muted-foreground" />
                        User Management
                      </Link>
                    ) : null}
                  </div>

                  <div className="border-t border-white/[0.06] pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={isLoggingOut}
                      onClick={() => {
                        setMenuOpen(false);
                        void logout();
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[#f87171] transition-colors hover:bg-[#381a1c]/80 disabled:opacity-50"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {isLoggingOut ? 'Signing out...' : 'Sign out'}
                    </button>
                  </div>
                </>
              ) : (
                <Link
                  href="/login"
                  role="menuitem"
                  onClick={() => setMenuOpen(false)}
                  className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-white/[0.06]"
                >
                  <LogIn className="h-3.5 w-3.5 text-primary" />
                  Sign in to workspace
                </Link>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
