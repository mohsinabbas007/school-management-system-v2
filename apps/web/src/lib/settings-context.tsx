'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type PublicSettings } from './api-client';

interface SettingsContextValue {
  settings: PublicSettings | null;
  loading: boolean;
}

const SettingsContext = createContext<SettingsContextValue>({ settings: null, loading: true });

const FALLBACK: PublicSettings = {
  schoolName: '[School Name]',
  currency: 'USD',
  dateFormat: 'DD/MM/YYYY',
  timezone: 'Asia/Riyadh',
  academicYearName: null,
  invoiceDueDays: 14,
};

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<PublicSettings | null>(null);
  const [loading, setLoading] = useState(true);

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

  return <SettingsContext.Provider value={{ settings, loading }}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  return useContext(SettingsContext);
}

export function useSchoolName(): string {
  const { settings } = useSettings();
  return settings?.schoolName ?? FALLBACK.schoolName;
}
