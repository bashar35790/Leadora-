'use client';

import { PanelLeftClose, PanelLeftOpen, Sparkles, X, Zap } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { NavLinks } from '@/components/layout/nav-links';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';

interface SidebarProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  collapsed,
  onToggleCollapse,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const { isAdmin } = useAuth();

  return (
    <>
      {/* Mobile Backdrop */}
      {mobileOpen ? (
        <div
          aria-hidden="true"
          onClick={onCloseMobile}
          className="fixed inset-0 z-40 bg-black/70 backdrop-blur-sm lg:hidden"
        />
      ) : null}

      {/* Sidebar Container */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex flex-col justify-between border-r border-white/[0.06] bg-surface-sidebar p-4 transition-all duration-200 lg:static lg:z-auto lg:border-r-0',
          collapsed ? 'lg:w-[76px]' : 'lg:w-60',
          mobileOpen
            ? 'w-64 translate-x-0'
            : '-translate-x-full lg:translate-x-0'
        )}
      >
        <div className="space-y-6">
          {/* Brand + Collapse Header */}
          <div
            className={cn(
              'flex items-center pt-1',
              collapsed ? 'justify-center px-0' : 'justify-between px-2'
            )}
          >
            <Link
              href="/dashboard"
              onClick={onCloseMobile}
              className="flex items-center gap-2.5"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Sparkles className="h-4 w-4" />
              </div>
              {!collapsed ? (
                <span className="text-base font-semibold tracking-tight text-white">
                  DokanMela
                </span>
              ) : null}
            </Link>

            {!collapsed ? (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Collapse sidebar"
                className="hidden rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-white lg:inline-flex"
              >
                <PanelLeftClose className="h-4 w-4" />
              </button>
            ) : null}

            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation"
              className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-white lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {collapsed ? (
            <div className="hidden justify-center lg:flex">
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="Expand sidebar"
                className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          <NavLinks
            collapsed={collapsed}
            isAdmin={isAdmin}
            onNavigate={onCloseMobile}
          />
        </div>

        {/* Bottom Spotlight Card */}
        {!collapsed ? (
          <div className="upgrade-spotlight-card rounded-2xl p-4 text-[#0d0e0d]">
            <div className="mb-3 flex h-7 w-7 items-center justify-center rounded-full bg-[#0d0e0d] text-primary">
              <Zap className="h-3.5 w-3.5 fill-current" />
            </div>
            <h3 className="text-sm font-semibold tracking-tight">
              AI Discovery Engine
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[#4b5145]">
              Launch targeted merchant discovery and Bangla AI pitch scoring.
            </p>
            <Button asChild size="sm" className="mt-4 w-full rounded-xl">
              <Link href="/discovery" onClick={onCloseMobile}>
                Find Leads
              </Link>
            </Button>
          </div>
        ) : (
          <div className="hidden justify-center lg:flex">
            <Button
              asChild
              size="icon"
              title="Find Leads"
              className="h-10 w-10 rounded-xl"
            >
              <Link href="/discovery">
                <Zap className="h-4 w-4 fill-current" />
              </Link>
            </Button>
          </div>
        )}
      </aside>
    </>
  );
}
