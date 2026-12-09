'use client';

import { useSchoolName } from '@/lib/settings-context';
import { SchoolLogo } from '@/components/ui/school-logo';

export function AuthBranding() {
  const schoolName = useSchoolName();
  return (
    <aside className="hidden w-[42%] flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
      <div className="flex items-center gap-3">
        <SchoolLogo
          imgClassName="size-11 shrink-0 rounded-xl bg-white object-contain p-1"
          fallbackWrapperClassName="flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground"
          iconClassName="size-6"
        />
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
