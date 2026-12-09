'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, KeyRound, LogOut, Menu, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from './theme-toggle';
import { roleLabel, useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

/**
 * Top header (Phase 4): the current user lives at the TOP RIGHT, not at
 * the bottom of the sidebar. The profile button shows the initials
 * avatar, name and role; the menu holds Change password, Settings
 * (admins) and Log out. Closes on outside click or Escape.
 */
export function Topbar({ title, onOpenMobileNav }: { title: string; onOpenMobileNav: () => void }) {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setMenuOpen(false);
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const menuItemClass =
    'flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur print:hidden supports-[backdrop-filter]:bg-background/60 sm:px-6">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Open navigation">
        <Menu className="size-5" />
      </Button>
      <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
      <div className="ml-auto flex items-center gap-2">
        <ThemeToggle />
        {user && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="Account menu"
              className="flex items-center gap-2 rounded-lg py-1 pl-1 pr-2 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                {user.firstName[0]}
                {user.lastName[0]}
              </span>
              <span className="hidden min-w-0 text-left sm:block">
                <span className="block truncate text-sm font-medium leading-tight">
                  {user.firstName} {user.lastName}
                </span>
                <span className="block truncate text-xs leading-tight text-muted-foreground">
                  {roleLabel(user.role)}
                </span>
              </span>
              <ChevronDown
                className={cn('size-4 shrink-0 text-muted-foreground transition-transform', menuOpen && 'rotate-180')}
              />
            </button>
            {menuOpen && (
              <>
                <button
                  aria-label="Close account menu"
                  className="fixed inset-0 z-40 cursor-default"
                  onClick={() => setMenuOpen(false)}
                />
                <div
                  role="menu"
                  aria-label="Account"
                  className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-lg"
                >
                  <div className="border-b px-4 py-3">
                    <p className="truncate text-sm font-medium">
                      {user.firstName} {user.lastName}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                    <p className="mt-2">
                      <span className="inline-flex items-center rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">
                        {roleLabel(user.role)}
                      </span>
                    </p>
                  </div>
                  <div className="space-y-0.5 p-1.5">
                    <Link role="menuitem" href="/change-password" onClick={() => setMenuOpen(false)} className={menuItemClass}>
                      <KeyRound className="size-4 text-muted-foreground" /> Change password
                    </Link>
                    {isAdmin && (
                      <Link role="menuitem" href="/settings" onClick={() => setMenuOpen(false)} className={menuItemClass}>
                        <Settings className="size-4 text-muted-foreground" /> Settings
                      </Link>
                    )}
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        void logout();
                      }}
                      className={cn(menuItemClass, 'text-destructive hover:bg-destructive/10')}
                    >
                      <LogOut className="size-4" /> Log out
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
