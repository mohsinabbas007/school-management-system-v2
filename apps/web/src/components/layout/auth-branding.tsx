'use client';

import { GraduationCap } from 'lucide-react';
import { useSchoolLogo, useSchoolName } from '@/lib/settings-context';

export function AuthBranding() {
  const schoolName = useSchoolName();
  const logoUrl = useSchoolLogo();
  return (
    <aside className="hidden w-[42%] flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
      <div className="flex items-center gap-3">
        {logoUrl ? (
          <img src={logoUrl} alt="School logo" className="size-11 shrink-0 rounded-xl bg-white object-contain p-1" />
        ) : (
          <span className="flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground">
            <GraduationCap className="size-6" />
          </span>
        )}
        <span className="text-xl font-semibold leading-tight">{schoolName}</span>
      </div>
      <div>
        <h2 className="max-w-md text-3xl font-semibold leading-snug">
          Admissions, attendance, fees, results and payroll — in one secure place.
        </h2>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-white/70">
          Sign in with your school email. Your role decides what you can see — and the system
          enforces it on every request, not just on screen.
        </p>
      </div>
      <p className="text-xs text-white/50">School Management System · Module 1 — Authentication</p>
    </aside>
  );
}
