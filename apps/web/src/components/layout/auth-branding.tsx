'use client';

import { Award, Briefcase, CalendarCheck, GraduationCap, ShieldCheck, Wallet } from 'lucide-react';
import { useSchoolName } from '@/lib/settings-context';
import { SchoolLogo } from '@/components/ui/school-logo';

const FEATURES = [
  { icon: GraduationCap, label: 'Admissions & student records' },
  { icon: CalendarCheck, label: 'Attendance in one tap' },
  { icon: Wallet, label: 'Fees, invoices & receipts' },
  { icon: Award, label: 'Results, report cards & promotion' },
  { icon: Briefcase, label: 'Teachers, payroll & expenses' },
];

/**
 * Auth branding panel (Phase 5 premium restyle): the navy panel now
 * carries soft teal glows, a larger logo tile, a feature list and a
 * security footer — a designed first impression instead of a flat
 * dark strip. Hidden on mobile; the login card shows its own compact
 * brand row there instead.
 */
export function AuthBranding() {
  const schoolName = useSchoolName();
  return (
    <aside className="relative hidden w-[42%] flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-accent/30 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 -left-16 size-80 rounded-full bg-sky-500/20 blur-3xl"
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
        <h2 className="max-w-md text-3xl font-bold leading-snug tracking-tight">
          Admissions, attendance, fees, results and payroll — in one secure place.
        </h2>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-white/70">
          Sign in with your school email. Your role decides what you can see — and the system
          enforces it on every request, not just on screen.
        </p>
        <ul className="mt-8 space-y-3">
          {FEATURES.map((feature) => (
            <li key={feature.label} className="flex items-center gap-3 text-sm text-white/85">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                <feature.icon className="size-4" aria-hidden="true" />
              </span>
              {feature.label}
            </li>
          ))}
        </ul>
      </div>
      <p className="relative flex items-center gap-2 text-xs text-white/50">
        <ShieldCheck className="size-4" aria-hidden="true" /> Role-based access · Audited changes ·
        School Management System
      </p>
    </aside>
  );
}
