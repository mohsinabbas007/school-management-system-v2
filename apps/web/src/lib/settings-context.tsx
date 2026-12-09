'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, settingsLogoUrl, type PublicSettings } from './api-client';

interface SettingsContextValue {
  settings: PublicSettings | null;
  loading: boolean;
  /** Re-fetch public settings (after an admin saves Settings). */
  refreshSettings: () => Promise<void>;
  /** Bumps on every settings refresh — the logo URL carries it so a freshly uploaded logo is never served from a stale 404 cache. */
  logoVersion: number;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: null,
  loading: true,
  refreshSettings: () => Promise.resolve(),
  logoVersion: 0,
});

const FALLBACK: PublicSettings = {
  schoolName: 'Qaid E Azam Model School',
  currency: 'PKR',
  dateFormat: 'DD/MM/YYYY',
  timezone: 'Asia/Karachi',
  academicYearName: null,
  invoiceDueDays: 14,
  hasLogo: false,
  logoVersion: 0,
  address: null,
  phone: null,
  email: null,
};

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [logoVersion, setLogoVersion] = useState(0);

  const refreshSettings = useCallback(async () => {
    try {
      setSettings(await api.publicSettings());
      setLogoVersion((v) => v + 1);
    } catch {
      setSettings((current) => current ?? FALLBACK);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .publicSettings()
      .then((result) => {
        if (!cancelled) setSettings(result);
      })
      .catch(() => {
        if (!cancelled) setSettings(FALLBACK);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <SettingsContext.Provider value={{ settings, loading, refreshSettings, logoVersion }}>
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsContextValue {
  return useContext(SettingsContext);
}

export function useSchoolName(): string {
  const { settings } = useSettings();
  return settings?.schoolName ?? FALLBACK.schoolName;
}

/** Public logo URL when a logo is uploaded, otherwise null (icon fallback). */
export function useSchoolLogo(): string | null {
  const { settings, logoVersion } = useSettings();
  // Phase 5 — prefer the SERVER logo version (settings updatedAt): the
  // URL changes exactly when the logo changes, so a browser that cached
  // a 404 for the old URL can never keep showing it. The local counter
  // is only a fallback for a settings payload without a version.
  const version = settings?.logoVersion ? settings.logoVersion : logoVersion;
  return settings?.hasLogo ? `${settingsLogoUrl()}?v=${version}` : null;
}
