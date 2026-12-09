'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  Bell,
  BookOpen,
  Briefcase,
  CalendarDays,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  GraduationCap,
  Loader2,
  Receipt,
  RefreshCw,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  formatMoney,
  type DashboardNotification,
  type DashboardSummary,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import {
  AttendanceTrendChart,
  IncomeVsExpensesChartCard,
  ResultsDistributionChart,
} from '@/components/dashboard/dashboard-charts';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth, roleLabel } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

/**
 * Dashboard (Module 11) — role-aware. Every figure comes from
 * GET /api/v1/dashboard/summary, which scopes each number server-side:
 * admins see the whole school, the accountant sees finance, teachers see
 * their classes, students see themselves and parents see their children.
 * Sections a role may not see are null and simply do not render.
 */

/**
 * Premium KPI card (Phase 4, refined in Phase 5): a solid full-colour
 * icon chip, a coloured top accent bar, a soft tint wash from the top,
 * a large value and a muted hint under a divider — the same live numbers
 * as before, only the presentation changed. All tone classes are
 * complete Tailwind literals so the compiler picks them up.
 */
const STAT_TONES = {
  teal: { chip: 'bg-teal-600', bar: 'bg-teal-600', tint: 'from-teal-600/[0.09]', dot: 'bg-teal-500' },
  sky: { chip: 'bg-sky-600', bar: 'bg-sky-600', tint: 'from-sky-600/[0.09]', dot: 'bg-sky-500' },
  emerald: { chip: 'bg-emerald-600', bar: 'bg-emerald-600', tint: 'from-emerald-600/[0.09]', dot: 'bg-emerald-500' },
  amber: { chip: 'bg-amber-600', bar: 'bg-amber-600', tint: 'from-amber-600/[0.09]', dot: 'bg-amber-500' },
  violet: { chip: 'bg-violet-600', bar: 'bg-violet-600', tint: 'from-violet-600/[0.09]', dot: 'bg-violet-500' },
  rose: { chip: 'bg-rose-600', bar: 'bg-rose-600', tint: 'from-rose-600/[0.09]', dot: 'bg-rose-500' },
} as const;
type StatTone = keyof typeof STAT_TONES;

function StatCard({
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
  tone: StatTone;
}) {
  const t = STAT_TONES[tone];
  return (
    <Card className="group relative min-w-0 overflow-hidden shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg">
      <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-1 ${t.bar}`} />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b to-transparent ${t.tint}`}
      />
      <CardHeader className="relative flex flex-row items-start justify-between space-y-0 pb-2 pt-5">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        <span
          className={`flex size-10 shrink-0 items-center justify-center rounded-xl text-white shadow-md ring-1 ring-white/20 transition-transform duration-200 group-hover:scale-105 ${t.chip}`}
        >
          <Icon className="size-5" strokeWidth={2.25} />
        </span>
      </CardHeader>
      <CardContent className="relative">
        {/* Phase 5 — the value never breaks mid-number: it used to wrap
            as "Rs 1 / ,225 / .00" because five cards squeezed into the
            narrow main column. Values are nowrap and sized per breakpoint
            so "Rs 1,225.00" fits at every width. */}
        <p className="whitespace-nowrap text-xl font-extrabold tracking-tight sm:text-2xl 2xl:text-[28px]">
          {value}
        </p>
        <p className="mt-2 flex items-start gap-1.5 border-t pt-2.5 text-xs text-muted-foreground">
          <span aria-hidden="true" className={`mt-1 size-1.5 shrink-0 rounded-full ${t.dot}`} />
          <span>{hint}</span>
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Phase 5 — shared panel frame for the dashboard's chart/attendance
 * cards: the same accent bar + tint wash language as the KPI cards, so
 * the whole dashboard reads as one designed surface.
 */
function PanelCard({
  tone,
  className,
  children,
}: {
  tone: StatTone;
  className?: string;
  children: ReactNode;
}) {
  const t = STAT_TONES[tone];
  return (
    <Card className={cn('relative min-w-0 overflow-hidden shadow-sm transition-shadow hover:shadow-md', className)}>
      <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-1 ${t.bar}`} />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b to-transparent ${t.tint}`}
      />
      {children}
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

      {/* Phase 5 — KPI cards span the FULL content width, above the
          main/side split. They used to live inside the narrow main
          column (five cards in ~630px at 1280px), which is why money
          values wrapped mid-number. Five columns only from 2xl, when
          there is room for them. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
        {isAdmin && (
          <>
            <StatCard
              label="Total students"
              value={String(summary.totals.students ?? 0)}
              hint="Active enrolments"
              icon={GraduationCap}
              tone="teal"
            />
            <StatCard
              label="Total teachers"
              value={String(summary.totals.teachers ?? 0)}
              hint="Active staff profiles"
              icon={Users}
              tone="sky"
            />
            <StatCard
              label="Fees collected (month)"
              value={formatMoney(summary.totals.feesCollectedMonthMinor ?? 0, currency)}
              hint="Posted payments this month"
              icon={CircleDollarSign}
              tone="emerald"
            />
            <StatCard
              label="Fees pending"
              value={formatMoney(summary.totals.feesPendingMinor ?? 0, currency)}
              hint={`${summary.totals.defaulterCount ?? 0} defaulter(s)`}
              icon={CircleDollarSign}
              tone="rose"
            />
            <StatCard
              label="Expenses (month)"
              value={formatMoney(summary.totals.expensesMonthMinor ?? 0, currency)}
              hint="Approved + paid this month"
              icon={CalendarDays}
              tone="amber"
            />
          </>
        )}
        {role === 'ACCOUNTANT' && summary.finance && (
          <>
            <StatCard
              label="Collected today"
              value={formatMoney(summary.finance.collectionsTodayMinor, currency)}
              hint="Posted payments today"
              icon={CircleDollarSign}
              tone="emerald"
            />
            <StatCard
              label="Collected (month)"
              value={formatMoney(summary.finance.collectionsMonthMinor, currency)}
              hint="Posted payments this month"
              icon={CircleDollarSign}
              tone="teal"
            />
            <StatCard
              label="Outstanding fees"
              value={formatMoney(summary.finance.outstandingMinor, currency)}
              hint={`${summary.finance.defaulterCount} defaulter(s)`}
              icon={CircleDollarSign}
              tone="rose"
            />
            <StatCard
              label="Expenses (month)"
              value={formatMoney(summary.finance.expensesMonthMinor, currency)}
              hint={`${formatMoney(summary.finance.expensesPendingMinor, currency)} pending`}
              icon={CalendarDays}
              tone="amber"
            />
            <StatCard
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
            <StatCard
              label="My classes"
              value={String(summary.myClasses?.length ?? 0)}
              hint="Classes you teach"
              icon={BookOpen}
              tone="sky"
            />
            <StatCard
              label="Registers to complete"
              value={String(myUnmarkedClasses.length)}
              hint="Classes unmarked today"
              icon={ClipboardList}
              tone="amber"
            />
            <StatCard
              label="Marks to enter"
              value={String(pendingMarkingCount)}
              hint="Open exam subjects"
              icon={ClipboardCheck}
              tone="violet"
            />
            <StatCard
              label="Today's attendance"
              value={`${summary.todayStudentAttendance?.present ?? 0} present`}
              hint={`${summary.todayStudentAttendance?.unmarked ?? 0} unmarked of ${summary.todayStudentAttendance?.total ?? 0}`}
              icon={UserCheck}
              tone="emerald"
            />
            <StatCard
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
            <StatCard
              label="My attendance (month)"
              value={`${summary.myOverview.attendance.percentage}%`}
              hint={`${summary.myOverview.attendance.present} present of ${summary.myOverview.attendance.workingDays} working days`}
              icon={UserCheck}
              tone="emerald"
            />
            <StatCard
              label="Fees due"
              value={formatMoney(summary.myOverview.feesDueMinor, currency)}
              hint="Outstanding across your invoices"
              icon={CircleDollarSign}
              tone="rose"
            />
            <StatCard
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
            <StatCard
              label="Upcoming tests"
              value={String(upcomingNotStarted)}
              hint="Tests to take"
              icon={ClipboardCheck}
              tone="sky"
            />
            <StatCard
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
            <StatCard
              label="My children"
              value={String(summary.children?.length ?? 0)}
              hint="Linked to your account"
              icon={Users}
              tone="sky"
            />
            <StatCard
              label="Fees due"
              value={formatMoney(childrenFeesDue, currency)}
              hint="Outstanding across your children"
              icon={CircleDollarSign}
              tone="rose"
            />
            <StatCard
              label="Upcoming tests"
              value={String(upcomingNotStarted)}
              hint="Tests your children still have to take"
              icon={ClipboardCheck}
              tone="amber"
            />
            <StatCard
              label="Today's attendance"
              value={`${summary.todayStudentAttendance?.present ?? 0} present`}
              hint={`${summary.todayStudentAttendance?.unmarked ?? 0} unmarked of ${summary.todayStudentAttendance?.total ?? 0}`}
              icon={UserCheck}
              tone="emerald"
            />
            <StatCard
              label="Children marked today"
              value={`${(summary.todayStudentAttendance?.total ?? 0) - (summary.todayStudentAttendance?.unmarked ?? 0)} of ${summary.todayStudentAttendance?.total ?? 0}`}
              hint="Across your children"
              icon={CalendarDays}
              tone="teal"
            />
          </>
        )}
      </div>

      {/* Main column: charts, attendance, role sections. Side column:
          notifications, recent activity, quick actions. */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
      {/* Charts — finance staff get income vs expenses; everyone with a trend gets it. */}
      <div className="grid gap-4 lg:grid-cols-2">
        {summary.incomeVsExpenses && (
          <PanelCard tone="emerald">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm">
                  <TrendingUp className="size-4" strokeWidth={2.25} />
                </span>
                Income vs. expenses
              </CardTitle>
              <CardDescription>
                {summary.incomeVsExpenses.year} · collected{' '}
                {formatMoney(summary.incomeVsExpenses.totalIncomeMinor, currency)} · spent{' '}
                {formatMoney(summary.incomeVsExpenses.totalExpensesMinor, currency)}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <IncomeVsExpensesChartCard data={summary.incomeVsExpenses} currency={currency} />
            </CardContent>
          </PanelCard>
        )}
        <PanelCard tone="sky">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-white shadow-sm">
                <UserCheck className="size-4" strokeWidth={2.25} />
              </span>
              Attendance trend
            </CardTitle>
            <CardDescription>
              {role === 'TEACHER'
                ? 'Your classes · last 30 working days'
                : role === 'STUDENT'
                  ? 'Your attendance · last 30 working days'
                  : role === 'PARENT'
                    ? 'Your children · last 30 working days'
                    : 'Whole school · last 30 working days'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {summary.attendanceTrend.length > 0 ? (
              <AttendanceTrendChart data={summary.attendanceTrend} />
            ) : (
              <p className="flex h-48 items-center justify-center text-sm text-muted-foreground">
                No attendance in the last 30 days.
              </p>
            )}
          </CardContent>
        </PanelCard>
        {summary.resultsDistribution && (
          <PanelCard tone="violet">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-white shadow-sm">
                  <GraduationCap className="size-4" strokeWidth={2.25} />
                </span>
                Results distribution
              </CardTitle>
              <CardDescription>
                {summary.resultsDistribution.examName} · average{' '}
                {summary.resultsDistribution.averagePercent ?? '—'}% ·{' '}
                {summary.resultsDistribution.passCount} passed,{' '}
                {summary.resultsDistribution.failCount} failed (pass{' '}
                {summary.resultsDistribution.passPercent}%)
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ResultsDistributionChart data={summary.resultsDistribution} />
            </CardContent>
          </PanelCard>
        )}
      </div>

      {/* Today's attendance. */}
      {(summary.todayStudentAttendance || summary.todayTeacherAttendance) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {summary.todayStudentAttendance && (
            <PanelCard tone="teal">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white shadow-sm">
                    <UserCheck className="size-4" strokeWidth={2.25} />
                  </span>
                  Today’s student attendance
                </CardTitle>
                <CardDescription>
                  {summary.todayStudentAttendance.present} present ·{' '}
                  {summary.todayStudentAttendance.late} late ·{' '}
                  {summary.todayStudentAttendance.absent} absent ·{' '}
                  {summary.todayStudentAttendance.leave} on leave ·{' '}
                  {summary.todayStudentAttendance.unmarked} unmarked
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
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
              </CardContent>
            </PanelCard>
          )}
          {summary.todayTeacherAttendance && (
            <PanelCard tone="teal">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-teal-600 text-white shadow-sm">
                    <Users className="size-4" strokeWidth={2.25} />
                  </span>
                  Today’s teacher attendance
                </CardTitle>
                <CardDescription>
                  {summary.todayTeacherAttendance.present} present ·{' '}
                  {summary.todayTeacherAttendance.late} late ·{' '}
                  {summary.todayTeacherAttendance.absent} absent ·{' '}
                  {summary.todayTeacherAttendance.leave} on leave ·{' '}
                  {summary.todayTeacherAttendance.unmarked} unmarked of{' '}
                  {summary.todayTeacherAttendance.total}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild variant="outline" size="sm">
                  <Link href="/teachers/attendance">
                    View staff attendance <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </CardContent>
            </PanelCard>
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

        </div>

        <aside className="min-w-0 space-y-6">
          {summary.notifications.length > 0 && (
            <PanelCard tone="amber">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-600 text-white shadow-sm">
                    <Bell className="size-4" strokeWidth={2.25} />
                  </span>
                  Needs your attention
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {summary.notifications.map((n) => (
                  <NotificationRow key={`${n.kind}-${n.href}`} notification={n} />
                ))}
              </CardContent>
            </PanelCard>
          )}

      {/* Recent activity. */}
      {summary.activity.length > 0 && (
        <PanelCard tone="sky">
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
            <CardDescription>Latest changes from the audit log.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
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
          </CardContent>
        </PanelCard>
      )}

      {/* Quick actions. */}
      <PanelCard tone="teal">
        <CardHeader>
          <CardTitle>Quick actions</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 sm:grid-cols-2">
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
        </CardContent>
      </PanelCard>
        </aside>
      </div>
    </div>
  );
}
