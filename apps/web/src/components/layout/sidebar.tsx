'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Award, BookOpen, Briefcase, CalendarCheck, ChevronsLeft, ChevronsRight, ClipboardList, Clock, GraduationCap, LayoutDashboard, LogOut, Package, Palmtree, Receipt, School, Settings, Users, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { roleLabel, useAuth } from '@/lib/auth-context';
import { useSchoolLogo } from '@/lib/settings-context';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  schoolName: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface NavItem {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: string[] | null;
}

/**
 * Grouped navigation (Phase 2 §2): Main, Academics, Finance, Admin —
 * instead of one flat list. Roles are unchanged; a group with no visible
 * item for the current role renders nothing.
 */
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Main',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: null },
    ],
  },
  {
    label: 'Academics',
    items: [
      { href: '/students', label: 'Students', icon: GraduationCap, roles: null },
      { href: '/attendance', label: 'Attendance', icon: CalendarCheck, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] },
      { href: '/holidays', label: 'Holidays', icon: Palmtree, roles: null },
      { href: '/results', label: 'Results', icon: Award, roles: ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'] },
      { href: '/syllabus', label: 'Syllabus', icon: BookOpen, roles: ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'] },
      { href: '/tests', label: 'Online Tests', icon: ClipboardList, roles: ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'] },
      { href: '/classes', label: 'Classes', icon: School, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] },
    ],
  },
  {
    label: 'Finance',
    items: [
      { href: '/fees', label: 'Fees', icon: Wallet, roles: null },
      { href: '/teachers', label: 'Teachers', icon: Briefcase, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] },
      { href: '/teachers/attendance', label: 'Staff Attendance', icon: Clock, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] },
      { href: '/teachers/leave', label: 'Leave', icon: CalendarCheck, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] },
      { href: '/teachers/payroll', label: 'Payroll', icon: Wallet, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] },
      { href: '/expenses', label: 'Expenses', icon: Receipt, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'] },
      { href: '/inventory', label: 'Inventory', icon: Package, roles: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] },
    ],
  },
  {
    label: 'Admin',
    items: [
      { href: '/users', label: 'Users', icon: Users, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { href: '/settings', label: 'Settings', icon: Settings, roles: ['SUPER_ADMIN', 'ADMIN'] },
    ],
  },
];

export function Sidebar({ collapsed, onToggle, schoolName, mobileOpen, onCloseMobile }: SidebarProps) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const logoUrl = useSchoolLogo();

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.roles || (user && item.roles.includes(user.role))),
  })).filter((group) => group.items.length > 0);

  const content = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 items-center gap-2 border-b border-white/10 px-4">
        {logoUrl ? (
          <img src={logoUrl} alt="School logo" className="size-9 shrink-0 rounded-lg bg-white object-contain p-0.5" />
        ) : (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
            <GraduationCap className="size-5" />
          </span>
        )}
        {!collapsed && (
          <span className="truncate text-base font-semibold leading-tight" title={schoolName}>
            {schoolName}
          </span>
        )}
      </div>

      <nav className="flex-1 space-y-4 overflow-y-auto p-3" aria-label="Main navigation">
        {visibleGroups.map((group) => (
          <div key={group.label}>
            {!collapsed && (
              <p className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                {group.label}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={onCloseMobile}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                      active
                        ? 'bg-accent text-accent-foreground shadow-sm'
                        : 'text-white/70 hover:bg-white/10 hover:text-white',
                      collapsed && 'justify-center px-0',
                    )}
                    title={collapsed ? item.label : undefined}
                  >
                    <item.icon className="size-4 shrink-0" />
                    {!collapsed && item.label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="border-t border-white/10 p-3">
        {user && (
          <div className={cn('mb-2 flex items-center gap-3 px-1', collapsed && 'justify-center')}>
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
              {user.firstName[0]}
              {user.lastName[0]}
            </span>
            {!collapsed && (
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {user.firstName} {user.lastName}
                </span>
                <span className="block truncate text-xs text-white/60">{roleLabel(user.role)}</span>
              </span>
            )}
          </div>
        )}
        <Button
          variant="ghost"
          size={collapsed ? 'icon' : 'sm'}
          className="w-full justify-start text-white/80 hover:bg-white/10 hover:text-white"
          onClick={() => void logout()}
        >
          <LogOut className="size-4" />
          {!collapsed && 'Log out'}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="mt-1 hidden w-full text-white/60 hover:bg-white/10 hover:text-white lg:flex"
          onClick={onToggle}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
        </Button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 hidden shrink-0 transition-all duration-200 print:hidden lg:block',
          collapsed ? 'w-16' : 'w-64',
        )}
      >
        {content}
      </aside>
      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 print:hidden lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button
            aria-label="Close navigation"
            className="absolute inset-0 bg-black/50"
            onClick={onCloseMobile}
          />
          <aside className="absolute inset-y-0 left-0 w-64">{content}</aside>
        </div>
      )}
    </>
  );
}
