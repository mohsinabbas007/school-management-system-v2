'use client';

import { ShieldCheck } from 'lucide-react';
import { useSchoolName } from '@/lib/settings-context';
import { SchoolLogo } from '@/components/ui/school-logo';
import { AuthIllustration } from './auth-illustration';

/**
 * Auth branding panel (Phase 10 redesign, after the reference login):
 * a light split-layout panel — soft sky/teal gradient, an original
 * education illustration, the school name and a short line — instead of
 * the old navy panel with a feature list. Hidden on mobile; the login
 * card carries its own logo + school name there. Dark mode uses a deep
 * navy gradient so the same illustration still reads.
 */
export function AuthBranding() {
  const schoolName = useSchoolName();
  return (
    <aside className="relative hidden w-[46%] flex-col justify-between overflow-hidden bg-gradient-to-br from-sky-100 via-blue-50 to-teal-100 p-10 text-slate-800 dark:from-[#0B1D33] dark:via-[#0F2A44] dark:to-[#0A2E2D] dark:text-white lg:flex">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-teal-300/30 blur-3xl dark:bg-teal-500/10"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 -left-16 size-80 rounded-full bg-sky-300/30 blur-3xl dark:bg-sky-500/10"
      />
      <div className="relative flex items-center gap-3">
        <SchoolLogo
          imgClassName="size-12 shrink-0 rounded-2xl bg-white object-contain p-1.5 shadow-lg"
          fallbackWrapperClassName="flex size-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground shadow-lg"
          iconClassName="size-6"
        />
        <span className="text-xl font-semibold leading-tight tracking-tight">{schoolName}</span>
      </div>
      <div className="relative">
        <AuthIllustration className="mx-auto w-full max-w-[480px]" />
        <h2 className="mt-6 max-w-md text-3xl font-bold leading-snug tracking-tight">
          Admissions, attendance, fees, results and payroll — in one secure place.
        </h2>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-600 dark:text-white/70">
          Sign in with your school email. Your role decides what you can see — and the system
          enforces it on every request, not just on screen.
        </p>
      </div>
      <p className="relative flex items-center gap-2 text-xs text-slate-500 dark:text-white/50">
        <ShieldCheck className="size-4" aria-hidden="true" /> Role-based access · Audited changes ·
        School Management System
      </p>
    </aside>
  );
}
