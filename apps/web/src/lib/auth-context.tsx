'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { api, ApiClientError, type AuthResponse } from './api-client';
import type { Role } from '@sms/shared';

export type AuthUser = AuthResponse['user'];

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string, rememberMe?: boolean) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    router.push('/login');
  }, [router]);

  useEffect(() => {
    api.setOnUnauthorized(() => {
      setUser(null);
    });
    // Restore the session on load: the refresh cookie survives reloads,
    // the access token does not (in-memory by design).
    let cancelled = false;
    api
      .refresh()
      .then((result) => {
        if (cancelled) return;
        api.setAccessToken(result.accessToken);
        setUser(result.user);
      })
      .catch(() => {
        // Not logged in — the auth pages handle the redirect.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(
    async (email: string, password: string, rememberMe = true): Promise<AuthUser> => {
      const result = await api.login(email, password, rememberMe);
      setUser(result.user);
      return result.user;
    },
    [],
  );

  const refreshUser = useCallback(async () => {
    const current = await api.me();
    setUser(current);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, login, logout, refreshUser }),
    [user, loading, login, logout, refreshUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

export function roleLabel(role: Role): string {
  switch (role) {
    case 'SUPER_ADMIN':
      return 'Super Admin';
    case 'ADMIN':
      return 'Principal / Admin';
    case 'ACCOUNTANT':
      return 'Accountant';
    case 'TEACHER':
      return 'Teacher';
    case 'STUDENT':
      return 'Student';
    case 'PARENT':
      return 'Parent';
  }
}

export function isApiError(error: unknown): error is ApiClientError {
  return error instanceof ApiClientError;
}
