'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { Sidebar } from '@/components/layout/sidebar';
import { Topbar } from '@/components/layout/topbar';
import { useAuth } from '@/lib/auth-context';
import { useSchoolName } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

const TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/users': 'Users',
  '/students': 'Students',
  '/students/new': 'Admit student',
  '/students/import': 'Import students',
  '/classes': 'Classes',
  '/holidays': 'Holidays',
  '/settings': 'Settings',
  '/change-password': 'Change password',
};

export default function AppLayout({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const schoolName = useSchoolName();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [user, loading, router]);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  if (loading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" role="status" aria-label="Loading" />
      </main>
    );
  }

  return (
    // overflow-x-clip: a wide child (e.g. a chart inside a grid card) can
    // never push the whole page into horizontal scroll again — the reported
    // Phase 3 glitch (page as a narrow strip, fixed sidebar overlapping
    // cut-off content) was exactly that: page-level horizontal overflow.
    // clip (unlike hidden) creates no scroll container, so the sticky
    // topbar and the fixed mobile drawer keep working.
    <div className="min-h-screen overflow-x-clip bg-background">
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed((v) => !v)}
        schoolName={schoolName}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div
        className={cn(
          'flex min-h-screen min-w-0 flex-col transition-all duration-200 print:pl-0',
          collapsed ? 'lg:pl-16' : 'lg:pl-64',
        )}
      >
        <Topbar title={TITLES[pathname] ?? 'Dashboard'} onOpenMobileNav={() => setMobileOpen(true)} />
        <main
          id="main-content"
          className="mx-auto w-full min-w-0 max-w-[1600px] flex-1 px-4 py-6 print:max-w-none print:px-0 print:py-0 sm:px-6"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
