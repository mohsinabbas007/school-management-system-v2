'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BookOpen,
  Briefcase,
  CalendarDays,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  Clock,
  GraduationCap,
  Layers,
  Loader2,
  MapPin,
  Receipt,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  formatMoney,
  type DashboardNotification,
  type DashboardSummary,
  type DashboardUpcomingDateSheetRow,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import {
  AttendanceTrendChart,
  DonutChart,
  IncomeVsExpensesChartCard,
  MiniBars,
  ResultsDistributionChart,
} from '@/components/dashboard/dashboard-charts';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth, roleLabel } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

/**
 * Dashboard (Module 11, redesigned Phase 10 after the "Bright Future
 * Academy" reference layout) — role-aware. Every figure comes from
 * GET /api/v1/dashboard/summary, which scopes each number server-side:
 * admins see the whole school, the accountant sees finance, teachers see
 * their classes, students see themselves and parents see their children.
 * Sections a role may not see are null and simply do not render.
 *
 * Reference-widget mapping (docs/phase-10.md): the six colourful stat
 * cards, the three wide gradient banners, the line chart, the donut and
 * the list/table panels are all real data. Modules we do not have are
 * NOT faked: there is no Homework module (no "Due Homework" card, no
 * homework donut, no homework submissions), no live classes (no "Join
 * Live" buttons) and no Notice Board module — those slots hold real
 * equivalents instead (fee-collection donut, published exam date-sheet
 * sittings, the audit-log activity feed).
 */

/** Gradient stat card (Phase 10, reference style): full-colour gradient, white text, faint watermark icon. */
const GRADIENT_TONES = {
  blue: 'from-blue-600 to-blue-500',
  teal: 'from-teal-600 to-teal-500',
  emerald: 'from-emerald-600 to-emerald-500',
  orange: 'from-orange-500 to-amber-500',
  violet: 'from-violet-600 to-purple-500',
  rose: 'from-rose-600 to-red-500',
} as const;
type GradientTone = keyof typeof GRADIENT_TONES;

function GradientStatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  icon: typeof Users;
  tone: GradientTone;
}) {
  return (
    <div
      className={cn(
        'relative min-w-0 overflow-hidden rounded-xl bg-gradient-to-br p-4 text-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg',
        GRADIENT_TONES[tone],
      )}
    >
      <Icon
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-3 -right-3 size-24 text-white/15"
        strokeWidth={1.5}
      />
      <p className="relative text-sm font-medium text-white/85">{label}</p>
      <p className="relative mt-1 whitespace-nowrap text-2xl font-extrabold tracking-tight 2xl:text-[28px]">
        {value}
      </p>
      <p className="relative mt-1 truncate text-xs text-white/75">{hint}</p>
    </div>
  );
}

/** Wide gradient banner (Phase 10, reference style): big figure + right-hand visual. */
function WideBanner({
  label,
  value,
  hint,
  tone,
  children,
}: {
  label: string;
  value: string;
  hint: string;
  tone: GradientTone;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'relative min-w-0 overflow-hidden rounded-xl bg-gradient-to-r p-5 text-white shadow-sm',
        GRADIENT_TONES[tone],
      )}
    >
      <div className="relative flex items-end justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="whitespace-nowrap text-xl font-extrabold tracking-tight sm:text-2xl">{value}</p>
          <p className="mt-1 text-sm font-medium text-white/85">{label}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-white/70">{hint}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Panel frame for the dashboard's chart/list cards (Phase 10): clean white card, title + optional "View all". */
function Panel({
  title,
  description,
  href,
  children,
  className,
}: {
  title: string;
  description?: string;
  href?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn('min-w-0 shadow-sm', className)}>
      <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 pb-3">
        <div className="min-w-0">
          <CardTitle className="text-base">{title}</CardTitle>
          {description ? <CardDescription className="mt-0.5">{description}</CardDescription> : null}
        </div>
        {href ? (
          <Link href={href} className="shrink-0 text-sm font-medium text-accent hover:underline">
            View all
          </Link>
        ) : null}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

/** Attention-panel dot colour by notification kind. */
const NOTIFICATION_DOT: Record<string, string> = {
  'defaulters': 'bg-rose-500',
  'fees-due': 'bg-rose-500',
  'payroll': 'bg-rose-500',
  'low-stock': 'bg-amber-500',
  'unmarked-attendance': 'bg-sky-500',
  'pending-marking': 'bg-sky-500',
  'manual-marking': 'bg-sky-500',
  'leave': 'bg-violet-500',
  'expense-approval': 'bg-violet-500',
  'expense-payment': 'bg-violet-500',
};

/** Phase 5 — short kind label shown as a pill on each attention row. */
const NOTIFICATION_KIND_LABEL: Record<string, string> = {
  'defaulters': 'Fees',
  'fees-due': 'Fees',
  'payroll': 'Payroll',
  'low-stock': 'Stock',
  'unmarked-attendance': 'Attendance',
  'pending-marking': 'Marking',
  'manual-marking': 'Marking',
  'leave': 'Leave',
  'expense-approval': 'Expenses',
  'expense-payment': 'Expenses',
};

/** Phase 5 — icon per quick-action label (labels come from the API). */
const QUICK_ACTION_ICONS: Record<string, typeof Users> = {
  'Admit student': GraduationCap,
  'Record payment': CircleDollarSign,
  'Mark attendance': UserCheck,
  'Generate invoices': Receipt,
  'New expense': Receipt,
  'New test': ClipboardList,
  'Payroll': Briefcase,
  'Expenses': Receipt,
  'Enter marks': ClipboardCheck,
  'My leave': CalendarDays,
  'Syllabus': BookOpen,
  'My results': Award,
  'Take a test': ClipboardList,
  'My fees': CircleDollarSign,
  'My children': Users,
  'Fees': Wallet,
  'Results': Award,
  'Attendance': CalendarDays,
};

function NotificationRow({ notification }: { notification: DashboardNotification }) {
  return (
    <Link
      href={notification.href}
      className="flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:border-accent/50 hover:bg-muted/50"
    >
      <span
        aria-hidden="true"
        className={`mt-1.5 size-2.5 shrink-0 rounded-full ${NOTIFICATION_DOT[notification.kind] ?? 'bg-teal-500'}`}
      />
      <span className="min-w-0">
        <span className="mr-1.5 inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {NOTIFICATION_KIND_LABEL[notification.kind] ?? 'Notice'}
        </span>
        <span className="font-medium">{notification.title}</span>
        <span className="text-muted-foreground"> — {notification.detail}</span>
      </span>
      <ArrowRight className="ml-auto mt-0.5 size-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-11" → "11 Dec" (no timezone shift: the string is a calendar date). */
function shortDayMonth(dateStr: string): string {
  const [, m, d] = dateStr.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[(m ?? 1) - 1] ?? ''}`;
}

function shortDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Phase 10 — "Top performing classes": class average in the latest published exam. */
function TopClassesPanel({ summary }: { summary: DashboardSummary }) {
  const top = summary.topClasses ?? [];
  return (
    <Panel title="Top performing classes" description="Latest published exam · class average" href="/results">
      {top.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No published exam results yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {top.map((c, i) => (
            <li key={c.classId} className="flex items-center gap-3">
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white',
                  i === 0 ? 'bg-amber-500' : i === 1 ? 'bg-slate-400' : i === 2 ? 'bg-orange-700' : 'bg-slate-300 dark:bg-slate-600',
                )}
              >
                {i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-medium">{c.className}</span>
                  <span className="shrink-0 text-sm font-bold">{c.averagePercent}%</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-teal-500"
                    style={{ width: `${Math.min(100, Math.max(0, c.averagePercent))}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {c.passCount} of {c.studentCount} passed
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Phase 10 — "Upcoming exams": next published date-sheet sittings (replaces the reference's "Upcoming classes"). */
function UpcomingExamsPanel({ summary }: { summary: DashboardSummary }) {
  const rows: DashboardUpcomingDateSheetRow[] = summary.upcomingDateSheet ?? [];
  return (
    <Panel title="Upcoming exams" description="Published date sheet · next sittings" href="/results">
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No upcoming exams scheduled.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {rows.map((r) => (
            <li key={`${r.examId}-${r.className}-${r.subjectName}-${r.date}`}>
              <Link
                href={`/results/exams/${r.examId}/date-sheet`}
                className="flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:border-accent/50 hover:bg-muted/50"
              >
                <span className="flex w-12 shrink-0 flex-col items-center rounded-lg bg-teal-600/10 px-1 py-1 text-teal-700 dark:text-teal-300">
                  <span className="text-base font-extrabold leading-none">{shortDayMonth(r.date).split(' ')[0]}</span>
                  <span className="text-[11px] font-semibold uppercase">{shortDayMonth(r.date).split(' ')[1]}</span>
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium">{r.subjectName}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                    <span className="font-medium text-foreground/80">{r.className}</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="size-3" aria-hidden="true" /> {r.startTime} – {r.endTime}
                    </span>
                    {r.room ? (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3" aria-hidden="true" /> {r.room}
                      </span>
                    ) : null}
                    {r.invigilatorName ? <span>{r.invigilatorName}</span> : null}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">{r.examName}</span>
                </span>
                <ArrowRight className="ml-auto mt-0.5 size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** Phase 10 — "Fee collection": latest posted payments (replaces the reference's homework submissions). */
function FeeCollectionPanel({ summary, currency }: { summary: DashboardSummary; currency: string }) {
  const payments = summary.recentPayments ?? [];
  return (
    <Panel title="Fee collection" description="Latest posted payments" href="/fees">
      {payments.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No payments recorded yet.</p>
      ) : (
        <ul className="space-y-2.5">
          {payments.map((p) => (
            <li
              key={p.paymentId}
              className="flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600/10 text-emerald-700 dark:text-emerald-300">
                <Receipt className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{p.studentName}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {p.className} · {shortDateTime(p.paidAt)}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span className="block font-bold">{formatMoney(p.amountMinor, currency)}</span>
                <span className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {p.method}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setSummary(await api.getDashboardSummary({}));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading your dashboard…
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="space-y-4">
        <Alert variant="destructive">
          <AlertDescription>{error ?? 'Could not load the dashboard.'}</AlertDescription>
        </Alert>
        <Button variant="outline" onClick={() => void load()}>
          Retry
        </Button>
      </div>
    );
  }

  const role = summary.role;
  const isAdmin = role === 'SUPER_ADMIN' || role === 'ADMIN';
  const isFinance = isAdmin || role === 'ACCOUNTANT';
  const unmarkedClasses =
    summary.todayStudentAttendance?.byClass.filter((c) => c.unmarked > 0) ?? [];
  const myUnmarkedClasses =
    summary.myClasses?.filter((c) => (c.todayAttendance?.unmarked ?? 0) > 0) ?? [];
  const pendingMarkingCount =
    summary.myClasses?.reduce((sum, c) => sum + c.pendingMarkEntry.length, 0) ?? 0;
  const upcomingTests =
    summary.myOverview?.upcomingTests ??
    summary.children?.flatMap((c) => c.upcomingTests) ??
    [];
  const upcomingNotStarted = upcomingTests.filter((t) => t.attemptStatus === null).length;
  const childrenFeesDue =
    summary.children?.reduce((sum, c) => sum + c.feesDueMinor, 0) ?? 0;
  const manualMarkingCount =
    summary.notifications.find((n) => n.kind === 'manual-marking')?.count ?? 0;

  // Phase 10 — average attendance % across the trend window (real data).
  const trendAvg =
    summary.attendanceTrend.length > 0
      ? Math.round(
          (summary.attendanceTrend.reduce((s, d) => s + d.percentage, 0) /
            summary.attendanceTrend.length) *
            10,
        ) / 10
      : null;

  // Phase 10 — fee donut slices (admin: totals, accountant: finance section).
  const feeCollected = isAdmin
    ? (summary.totals.feesCollectedMonthMinor ?? 0)
    : (summary.finance?.collectionsMonthMinor ?? 0);
  const feePending = isAdmin
    ? (summary.totals.feesPendingMinor ?? 0)
    : (summary.finance?.outstandingMinor ?? 0);
  const feeOverdue = isAdmin
    ? (summary.totals.feesOverdueMinor ?? 0)
    : (summary.finance?.overdueMinor ?? 0);
  const feeDonutSlices = [
    { name: 'Collected this month', value: feeCollected, fill: '#059669' },
    { name: 'Outstanding', value: Math.max(0, feePending - feeOverdue), fill: '#D97706' },
    { name: 'Overdue', value: feeOverdue, fill: '#E11D48' },
  ];
  const feeDonutCentre =
    feeCollected + feePending > 0
      ? `${Math.round((feeCollected / (feeCollected + feePending)) * 100)}%`
      : '—';

  // Phase 10 — today's attendance donut (teacher / parent, children-scoped).
  const today = summary.todayStudentAttendance;
  const todayDonutSlices = today
    ? [
        { name: 'Present', value: today.present, fill: '#059669' },
        { name: 'Late', value: today.late, fill: '#D97706' },
        { name: 'Absent', value: today.absent, fill: '#E11D48' },
        { name: 'Unmarked', value: today.unmarked, fill: '#64748B' },
      ]
    : [];
  const todayAttendedPct =
    today && today.total > 0
      ? Math.round(((today.present + today.late) / today.total) * 100)
      : null;

  // Phase 10 — this month's attendance donut (student).
  const monthAtt = summary.myOverview?.attendance;
  const monthDonutSlices = monthAtt
    ? [
        { name: 'Days present', value: monthAtt.present, fill: '#059669' },
        { name: 'Days missed', value: Math.max(0, monthAtt.workingDays - monthAtt.present), fill: '#E11D48' },
      ]
    : [];

  const monthlyIncome = summary.incomeVsExpenses?.months.map((m) => m.incomeMinor) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome back${user ? `, ${user.firstName}` : ''}`}
        description={`Signed in as ${user ? roleLabel(user.role) : '…'} · ${summary.academicYear.name} · ${summary.date}`}
        actions={
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="size-4" /> Refresh
          </Button>
        }
      />

      {/* Row 1 — six colourful stat cards (reference style), real numbers only. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        {isAdmin && (
          <>
            <GradientStatCard
              label="Students"
              value={String(summary.totals.students ?? 0)}
              hint="Active enrolments"
              icon={GraduationCap}
              tone="blue"
            />
            <GradientStatCard
              label="Teachers"
              value={String(summary.totals.teachers ?? 0)}
              hint="Active staff profiles"
              icon={Users}
              tone="teal"
            />
            <GradientStatCard
              label="Classes"
              value={String(summary.totals.classes ?? 0)}
              hint={summary.academicYear.name}
              icon={BookOpen}
              tone="emerald"
            />
            <GradientStatCard
              label="Subjects"
              value={String(summary.totals.subjects ?? 0)}
              hint="Across all classes"
              icon={Layers}
              tone="orange"
            />
            <GradientStatCard
              label="Defaulters"
              value={String(summary.totals.defaulterCount ?? 0)}
              hint="Students with overdue fees"
              icon={AlertTriangle}
              tone="rose"
            />
            <GradientStatCard
              label="Expenses (month)"
              value={formatMoney(summary.totals.expensesMonthMinor ?? 0, currency)}
              hint="Approved + paid this month"
              icon={Receipt}
              tone="violet"
            />
          </>
        )}
        {role === 'ACCOUNTANT' && summary.finance && (
          <>
            <GradientStatCard
              label="Collected today"
              value={formatMoney(summary.finance.collectionsTodayMinor, currency)}
              hint="Posted payments today"
              icon={CircleDollarSign}
              tone="emerald"
            />
            <GradientStatCard
              label="Collected (month)"
              value={formatMoney(summary.finance.collectionsMonthMinor, currency)}
              hint="Posted payments this month"
              icon={CircleDollarSign}
              tone="teal"
            />
            <GradientStatCard
              label="Outstanding fees"
              value={formatMoney(summary.finance.outstandingMinor, currency)}
              hint={`${summary.finance.defaulterCount} defaulter(s)`}
              icon={CircleDollarSign}
              tone="rose"
            />
            <GradientStatCard
              label="Expenses (month)"
              value={formatMoney(summary.finance.expensesMonthMinor, currency)}
              hint={`${formatMoney(summary.finance.expensesPendingMinor, currency)} pending`}
              icon={Receipt}
              tone="orange"
            />
            <GradientStatCard
              label="Payroll outstanding"
              value={
                summary.finance.payroll
                  ? formatMoney(summary.finance.payroll.outstandingMinor, currency)
                  : '—'
              }
              hint={
                summary.finance.payroll
                  ? `${summary.finance.payroll.unpaidSlips} unpaid slip(s) · ${summary.finance.payroll.month}/${summary.finance.payroll.year}`
                  : 'No payroll run yet'
              }
              icon={Users}
              tone="violet"
            />
          </>
        )}
        {role === 'TEACHER' && (
          <>
            <GradientStatCard
              label="My classes"
              value={String(summary.myClasses?.length ?? 0)}
              hint="Classes you teach"
              icon={BookOpen}
              tone="blue"
            />
            <GradientStatCard
              label="Registers to complete"
              value={String(myUnmarkedClasses.length)}
              hint="Classes unmarked today"
              icon={ClipboardList}
              tone="orange"
            />
            <GradientStatCard
              label="Marks to enter"
              value={String(pendingMarkingCount)}
              hint="Open exam subjects"
              icon={ClipboardCheck}
              tone="violet"
            />
            <GradientStatCard
              label="Today's attendance"
              value={`${summary.todayStudentAttendance?.present ?? 0} present`}
              hint={`${summary.todayStudentAttendance?.unmarked ?? 0} unmarked of ${summary.todayStudentAttendance?.total ?? 0}`}
              icon={UserCheck}
              tone="emerald"
            />
            <GradientStatCard
              label="Short answers to mark"
              value={String(manualMarkingCount)}
              hint="Unmarked answers on your tests"
              icon={TrendingUp}
              tone="rose"
            />
          </>
        )}
        {role === 'STUDENT' && summary.myOverview && (
          <>
            <GradientStatCard
              label="My attendance (month)"
              value={`${summary.myOverview.attendance.percentage}%`}
              hint={`${summary.myOverview.attendance.present} present of ${summary.myOverview.attendance.workingDays} working days`}
              icon={UserCheck}
              tone="emerald"
            />
            <GradientStatCard
              label="Fees due"
              value={formatMoney(summary.myOverview.feesDueMinor, currency)}
              hint="Outstanding across your invoices"
              icon={CircleDollarSign}
              tone="rose"
            />
            <GradientStatCard
              label="Latest result"
              value={
                summary.myOverview.latestResult
                  ? `${summary.myOverview.latestResult.percent}% (${summary.myOverview.latestResult.grade})`
                  : '—'
              }
              hint={summary.myOverview.latestResult?.examName ?? 'No published exam yet'}
              icon={GraduationCap}
              tone="violet"
            />
            <GradientStatCard
              label="Upcoming tests"
              value={String(upcomingNotStarted)}
              hint="Tests to take"
              icon={ClipboardCheck}
              tone="blue"
            />
            <GradientStatCard
              label="My class"
              value={summary.myOverview.className}
              hint={`${summary.myOverview.sectionName} · ${summary.myOverview.admissionNo}`}
              icon={BookOpen}
              tone="teal"
            />
          </>
        )}
        {role === 'PARENT' && (
          <>
            <GradientStatCard
              label="My children"
              value={String(summary.children?.length ?? 0)}
              hint="Linked to your account"
              icon={Users}
              tone="blue"
            />
            <GradientStatCard
              label="Fees due"
              value={formatMoney(childrenFeesDue, currency)}
              hint="Outstanding across your children"
              icon={CircleDollarSign}
              tone="rose"
            />
            <GradientStatCard
              label="Upcoming tests"
              value={String(upcomingNotStarted)}
              hint="Tests your children still have to take"
              icon={ClipboardCheck}
              tone="orange"
            />
            <GradientStatCard
              label="Today's attendance"
              value={`${summary.todayStudentAttendance?.present ?? 0} present`}
              hint={`${summary.todayStudentAttendance?.unmarked ?? 0} unmarked of ${summary.todayStudentAttendance?.total ?? 0}`}
              icon={UserCheck}
              tone="emerald"
            />
            <GradientStatCard
              label="Children marked today"
              value={`${(summary.todayStudentAttendance?.total ?? 0) - (summary.todayStudentAttendance?.unmarked ?? 0)} of ${summary.todayStudentAttendance?.total ?? 0}`}
              hint="Across your children"
              icon={CalendarDays}
              tone="teal"
            />
          </>
        )}
      </div>

      {/* Row 2 — three wide gradient banners (finance staff only). */}
      {isFinance && (
        <div className="grid gap-4 lg:grid-cols-3">
          <WideBanner
            label={isAdmin ? 'Fees collected this month' : 'Collected today'}
            value={formatMoney(isAdmin ? feeCollected : (summary.finance?.collectionsTodayMinor ?? 0), currency)}
            hint={isAdmin ? 'Posted payments this month' : 'Posted payments today'}
            tone="emerald"
          >
            <MiniBars values={monthlyIncome} className="h-10 w-28 shrink-0 text-white" />
          </WideBanner>
          <WideBanner
            label="Attendance"
            value={trendAvg === null ? '—' : `${trendAvg}%`}
            hint="Average attendance · last 30 working days"
            tone="teal"
          >
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
              <ShieldCheck className="size-6" aria-hidden="true" />
            </span>
          </WideBanner>
          <WideBanner
            label={isAdmin ? 'Due fees' : 'Overdue fees'}
            value={formatMoney(isAdmin ? feePending : feeOverdue, currency)}
            hint={
              isAdmin
                ? `${formatMoney(feeOverdue, currency)} overdue · ${summary.totals.defaulterCount ?? 0} defaulter(s)`
                : `${summary.finance?.defaulterCount ?? 0} defaulter(s) · ${formatMoney(feePending, currency)} outstanding`
            }
            tone="violet"
          >
            <span className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-white/15 ring-1 ring-white/25">
              <Wallet className="size-6" aria-hidden="true" />
            </span>
          </WideBanner>
        </div>
      )}

      {/* Row 3 — attendance trend, donut, top classes / upcoming tests. */}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel
          title="Attendance trend"
          description={
            role === 'TEACHER'
              ? 'Your classes · last 30 working days'
              : role === 'STUDENT'
                ? 'Your attendance · last 30 working days'
                : role === 'PARENT'
                  ? 'Your children · last 30 working days'
                  : 'Whole school · last 30 working days'
          }
        >
          {summary.attendanceTrend.length > 0 ? (
            <AttendanceTrendChart data={summary.attendanceTrend} />
          ) : (
            <p className="flex h-48 items-center justify-center text-sm text-muted-foreground">
              No attendance in the last 30 days.
            </p>
          )}
        </Panel>
        {isFinance ? (
          <Panel title="Fee status" description="This month · collected vs outstanding">
            <DonutChart
              slices={feeDonutSlices}
              centerValue={feeDonutCentre}
              centerLabel="of fees collected"
              formatValue={(v) => formatMoney(v, currency)}
            />
          </Panel>
        ) : role === 'STUDENT' ? (
          <Panel title="Attendance this month" description="Your working days">
            <DonutChart
              slices={monthDonutSlices}
              centerValue={monthAtt ? `${monthAtt.percentage}%` : '—'}
              centerLabel="attendance this month"
              formatValue={(v) => `${v} day${v === 1 ? '' : 's'}`}
            />
          </Panel>
        ) : (
          <Panel title="Today's attendance" description="Your classes · present, late, absent, unmarked">
            <DonutChart
              slices={todayDonutSlices}
              centerValue={todayAttendedPct === null ? '—' : `${todayAttendedPct}%`}
              centerLabel="attended today"
              formatValue={(v) => `${v} student${v === 1 ? '' : 's'}`}
            />
          </Panel>
        )}
        {summary.topClasses !== null ? (
          <TopClassesPanel summary={summary} />
        ) : (
          <Panel title="Upcoming tests" description="Online tests to take" href="/tests">
            {upcomingTests.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No upcoming tests.</p>
            ) : (
              <ul className="space-y-2.5">
                {upcomingTests.slice(0, 5).map((t) => (
                  <li key={t.testId}>
                    <Link
                      href="/tests"
                      className="flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:border-accent/50 hover:bg-muted/50"
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sky-600/10 text-sky-700 dark:text-sky-300">
                        <ClipboardList className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{t.testTitle}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {t.subjectName} · {t.className} · closes {shortDateTime(t.closesAt)}
                          {t.attemptStatus ? ` · ${t.attemptStatus}` : ' · not started'}
                        </span>
                      </span>
                      <ArrowRight className="ml-auto mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        )}
      </div>

      {/* Row 4 — upcoming exams, attention, fee collection. */}
      <div className={cn('grid gap-4', isFinance ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
        <UpcomingExamsPanel summary={summary} />
        {summary.notifications.length > 0 && (
          <Panel title="Needs your attention" description="Alerts for your role">
            <div className="space-y-2">
              {summary.notifications.map((n) => (
                <NotificationRow key={`${n.kind}-${n.href}`} notification={n} />
              ))}
            </div>
          </Panel>
        )}
        {isFinance && <FeeCollectionPanel summary={summary} currency={currency} />}
      </div>

      {/* Row 5 — income vs expenses + results distribution (as the role allows). */}
      {(summary.incomeVsExpenses || summary.resultsDistribution) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {summary.incomeVsExpenses && (
            <Panel
              title="Income vs. expenses"
              description={`${summary.incomeVsExpenses.year} · collected ${formatMoney(summary.incomeVsExpenses.totalIncomeMinor, currency)} · spent ${formatMoney(summary.incomeVsExpenses.totalExpensesMinor, currency)}`}
            >
              <IncomeVsExpensesChartCard data={summary.incomeVsExpenses} currency={currency} />
            </Panel>
          )}
          {summary.resultsDistribution && (
            <Panel
              title="Results distribution"
              description={`${summary.resultsDistribution.examName} · average ${summary.resultsDistribution.averagePercent ?? '—'}% · ${summary.resultsDistribution.passCount} passed, ${summary.resultsDistribution.failCount} failed (pass ${summary.resultsDistribution.passPercent}%)`}
            >
              <ResultsDistributionChart data={summary.resultsDistribution} />
            </Panel>
          )}
        </div>
      )}

      {/* Today's attendance (with the unmarked-class warning). */}
      {(summary.todayStudentAttendance || summary.todayTeacherAttendance) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {summary.todayStudentAttendance && (
            <Panel
              title="Today’s student attendance"
              description={`${summary.todayStudentAttendance.present} present · ${summary.todayStudentAttendance.late} late · ${summary.todayStudentAttendance.absent} absent · ${summary.todayStudentAttendance.leave} on leave · ${summary.todayStudentAttendance.unmarked} unmarked`}
            >
              <div className="space-y-2">
                {unmarkedClasses.length > 0 && (
                  <Alert>
                    <AlertTriangle className="size-4" />
                    <AlertDescription>
                      {unmarkedClasses.length} class(es) still unmarked today:{' '}
                      {unmarkedClasses.map((c) => `${c.className} ${c.sectionName}`).join(', ')}.
                    </AlertDescription>
                  </Alert>
                )}
                <Button asChild variant="outline" size="sm">
                  <Link href="/attendance">
                    View today’s attendance <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </div>
            </Panel>
          )}
          {summary.todayTeacherAttendance && (
            <Panel
              title="Today’s teacher attendance"
              description={`${summary.todayTeacherAttendance.present} present · ${summary.todayTeacherAttendance.late} late · ${summary.todayTeacherAttendance.absent} absent · ${summary.todayTeacherAttendance.leave} on leave · ${summary.todayTeacherAttendance.unmarked} unmarked of ${summary.todayTeacherAttendance.total}`}
            >
              <Button asChild variant="outline" size="sm">
                <Link href="/teachers/attendance">
                  View staff attendance <ArrowRight className="size-4" />
                </Link>
              </Button>
            </Panel>
          )}
        </div>
      )}

      {/* Teacher: my classes. */}
      {role === 'TEACHER' && summary.myClasses && (
        <Card>
          <CardHeader>
            <CardTitle>My classes today</CardTitle>
            <CardDescription>Registers to complete, syllabus progress and pending marking.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {summary.myClasses.length === 0 && (
              <p className="text-sm text-muted-foreground">
                You are not assigned to any classes yet.
              </p>
            )}
            {summary.myClasses.map((c) => (
              <div
                key={`${c.classId}-${c.sectionId}`}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm"
              >
                <span className="font-medium">
                  {c.className} {c.sectionName}
                </span>
                <span className="min-w-0 break-words text-muted-foreground">{c.studentCount} students</span>
                <span className="text-muted-foreground">
                  Today: {c.todayAttendance?.present ?? 0} present,{' '}
                  {c.todayAttendance?.unmarked ?? 0} unmarked
                </span>
                <span className="text-muted-foreground">
                  Syllabus:{' '}
                  {c.syllabusProgressPercent === null
                    ? 'no syllabus yet'
                    : `${c.syllabusProgressPercent}% complete`}
                </span>
                {c.pendingMarkEntry.length > 0 && (
                  <span className="text-muted-foreground">
                    Marks to enter:{' '}
                    {c.pendingMarkEntry
                      .map((e) => `${e.examName} — ${e.subjectName} (${e.markedCount}/${e.totalCount})`)
                      .join('; ')}
                  </span>
                )}
                <Button asChild variant="outline" size="sm" className="ml-auto">
                  <Link href="/attendance">Mark attendance</Link>
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Student: my overview. */}
      {role === 'STUDENT' && summary.myOverview && (
        <Card>
          <CardHeader>
            <CardTitle>My overview</CardTitle>
            <CardDescription>
              {summary.myOverview.studentName} · {summary.myOverview.className}{' '}
              {summary.myOverview.sectionName}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              Attendance this month: {summary.myOverview.attendance.percentage}% (
              {summary.myOverview.attendance.present} present of{' '}
              {summary.myOverview.attendance.workingDays} working days).
            </p>
            <p>
              Fees due: {formatMoney(summary.myOverview.feesDueMinor, currency)}.{' '}
              <Link href="/fees" className="underline">
                View my fees
              </Link>
            </p>
            {summary.myOverview.latestResult && (
              <p>
                Latest result: {summary.myOverview.latestResult.examName} —{' '}
                {summary.myOverview.latestResult.percent}% (
                {summary.myOverview.latestResult.grade}).{' '}
                <Link href="/results" className="underline">
                  View my results
                </Link>
              </p>
            )}
            {summary.myOverview.upcomingTests.length > 0 && (
              <div>
                <p className="font-medium">Upcoming tests</p>
                <ul className="list-disc pl-5 text-muted-foreground">
                  {summary.myOverview.upcomingTests.map((t) => (
                    <li key={t.testId}>
                      {t.testTitle} ({t.subjectName}) — closes{' '}
                      {new Date(t.closesAt).toLocaleDateString()}
                      {t.attemptStatus ? ` · ${t.attemptStatus}` : ' · not started'}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Parent: children cards. */}
      {role === 'PARENT' && summary.children && (
        <Card>
          <CardHeader>
            <CardTitle>My children</CardTitle>
            <CardDescription>Attendance, fees due, latest results and upcoming tests.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {summary.children.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No children are linked to your account yet.
              </p>
            )}
            {summary.children.map((child) => (
              <div key={child.studentId} className="rounded-md border px-3 py-2 text-sm">
                <p className="font-medium">
                  {child.studentName} · {child.className} {child.sectionName}
                </p>
                <p className="text-muted-foreground">
                  Attendance this month: {child.attendance.percentage}% · Fees due:{' '}
                  {formatMoney(child.feesDueMinor, currency)}
                  {child.latestResult
                    ? ` · Latest result: ${child.latestResult.examName} ${child.latestResult.percent}% (${child.latestResult.grade})`
                    : ' · No published result yet'}
                </p>
                {child.upcomingTests.length > 0 && (
                  <p className="text-muted-foreground">
                    Upcoming tests:{' '}
                    {child.upcomingTests.map((t) => t.testTitle).join(', ')}
                  </p>
                )}
                <div className="mt-2 flex gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/students/${child.studentId}`}>Profile</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/fees">Fees</Link>
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Recent activity + quick actions. */}
      <div className="grid gap-4 lg:grid-cols-2">
        {summary.activity.length > 0 && (
          <Panel title="Recent activity" description="Latest changes from the audit log.">
            <div className="space-y-2">
              {summary.activity.map((item) => (
                <div key={item.id} className="flex items-start gap-3 text-sm">
                  <span className="shrink-0 rounded bg-muted px-2 py-0.5 font-mono text-xs">
                    {item.action}
                  </span>
                  <span className="min-w-0 break-words text-muted-foreground">
                    {item.entityType}
                    {item.actorName ? ` · by ${item.actorName}` : ''} ·{' '}
                    {new Date(item.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </Panel>
        )}
        <Panel title="Quick actions">
          <div className="grid gap-2 sm:grid-cols-2">
            {summary.quickActions.map((action) => {
              const Icon = QUICK_ACTION_ICONS[action.label] ?? ArrowRight;
              return (
                <Button
                  key={action.href + action.label}
                  asChild
                  variant="outline"
                  size="sm"
                  className="h-auto justify-start gap-2 py-2.5 transition-colors hover:border-accent hover:bg-accent/5 hover:text-accent"
                >
                  <Link href={action.href}>
                    <Icon className="size-4 shrink-0" /> {action.label}
                    <ArrowRight className="ml-auto size-4 shrink-0 opacity-50" />
                  </Link>
                </Button>
              );
            })}
          </div>
        </Panel>
      </div>
    </div>
  );
}
