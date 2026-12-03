'use client';

import {
  Compass,
  History,
  LayoutDashboard,
  Settings,
  UserCog,
  Users,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  adminOnly?: boolean;
}

export const DASHBOARD_NAV_ITEMS: NavItem[] = [
  {
    href: '/dashboard',
    label: 'Overview',
    icon: LayoutDashboard,
  },
  {
    href: '/discovery',
    label: 'Find Leads',
    icon: Compass,
  },
  {
    href: '/leads',
    label: 'Leads',
    icon: Users,
  },
  {
    href: '/jobs',
    label: 'Search History',
    icon: History,
  },
  {
    href: '/users',
    label: 'Users',
    icon: UserCog,
    adminOnly: true,
  },
  {
    href: '/settings',
    label: 'Settings',
    icon: Settings,
  },
];

export function isNavItemActive(pathname: string, href: string): boolean {
  if (href === '/dashboard') {
    return pathname === '/dashboard';
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

interface NavLinksProps {
  collapsed?: boolean;
  isAdmin?: boolean;
  onNavigate?: () => void;
}

export function NavLinks({
  collapsed = false,
  isAdmin = false,
  onNavigate,
}: NavLinksProps) {
  const pathname = usePathname();
  const visibleItems = DASHBOARD_NAV_ITEMS.filter(
    item => !item.adminOnly || isAdmin
  );

  return (
    <nav aria-label="Primary Navigation" className="space-y-1.5">
      {visibleItems.map(item => {
        const Icon = item.icon;
        const active = isNavItemActive(pathname, item.href);

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            title={collapsed ? item.label : undefined}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition-all',
              collapsed && 'justify-center px-2.5',
              active
                ? 'bg-primary font-semibold text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:bg-white/[0.05] hover:text-white'
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            {!collapsed ? <span className="truncate">{item.label}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
