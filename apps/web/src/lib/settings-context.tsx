'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, settingsLogoUrl, type PublicSettings } from './api-client';

interface SettingsContextValue {
  settings: PublicSettings | null;
  loading: boolean;
  /** Re-fetch public settings (after an admin saves Settings). */
  refreshSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue>({
  settings: null,
  loading: true,
  refreshSettings: () => Promise.resolve(),
});

const FALLBACK: PublicSettings = {
  schoolName: 'Qaid E Azam Model School',
  currency: 'PKR',
  dateFormat: 'DD/MM/YYYY',
  timezone: 'Asia/Karachi',
  academicYearName: null,
  invoiceDueDays: 14,
  hasLogo: false,
  address: null,
  phone: null,
  email: null,
};

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshSettings = useCallback(async () => {
    try {
      setSettings(await api.publicSettings());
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
    <SettingsContext.Provider value={{ settings, loading, refreshSettings }}>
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
  const { settings } = useSettings();
  return settings?.hasLogo ? settingsLogoUrl() : null;
}
