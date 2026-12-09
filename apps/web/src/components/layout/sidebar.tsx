'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Award, BookOpen, Briefcase, CalendarCheck, ChevronsLeft, ChevronsRight, ClipboardList, Clock, GraduationCap, LayoutDashboard, Package, Palmtree, Receipt, School, Settings, Users, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { SchoolLogo } from '@/components/ui/school-logo';
import { useAuth } from '@/lib/auth-context';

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
 *
 * Phase 4 — every icon sits on a solid, full-colour chip (one colour per
 * group) instead of a thin outline glyph, so the nav reads as coloured
 * at a glance. The chip colours are complete Tailwind literals so the
 * compiler picks them up.
 */
const NAV_GROUPS: { label: string; chip: string; items: NavItem[] }[] = [
  {
    label: 'Main',
    chip: 'bg-teal-600',
    items: [
      { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: null },
    ],
  },
  {
    label: 'Academics',
    chip: 'bg-sky-600',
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
    chip: 'bg-amber-600',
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
    chip: 'bg-violet-600',
    items: [
      { href: '/users', label: 'Users', icon: Users, roles: ['SUPER_ADMIN', 'ADMIN'] },
      { href: '/settings', label: 'Settings', icon: Settings, roles: ['SUPER_ADMIN', 'ADMIN'] },
    ],
  },
];

export function Sidebar({ collapsed, onToggle, schoolName, mobileOpen, onCloseMobile }: SidebarProps) {
  const pathname = usePathname();
  const { user } = useAuth();

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.roles || (user && item.roles.includes(user.role))),
  })).filter((group) => group.items.length > 0);

  const content = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-16 items-center gap-2 border-b border-white/10 px-4">
        <SchoolLogo
          imgClassName="size-9 shrink-0 rounded-lg bg-white object-contain p-0.5"
          fallbackWrapperClassName="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground"
          iconClassName="size-5"
        />
        {!collapsed && (
          <span className="min-w-0 truncate text-base font-semibold leading-tight" title={schoolName}>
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
                    <span
                      className={cn(
                        'flex size-7 shrink-0 items-center justify-center rounded-md text-white shadow-sm',
                        group.chip,
                      )}
                    >
                      <item.icon className="size-4" strokeWidth={2.25} />
                    </span>
                    {!collapsed && item.label}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Phase 4 — the current user moved to the top-right header
          (Topbar profile menu); the sidebar bottom keeps only the
          collapse toggle. */}
      <div className="border-t border-white/10 p-3">
        <Button
          variant="ghost"
          size="icon"
          className="hidden w-full text-white/60 hover:bg-white/10 hover:text-white lg:flex"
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
