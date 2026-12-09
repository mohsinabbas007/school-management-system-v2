'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BookOpen,
  CalendarDays,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  GraduationCap,
  Loader2,
  RefreshCw,
  TrendingUp,
  UserCheck,
  Users,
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

/**
 * Dashboard (Module 11) — role-aware. Every figure comes from
 * GET /api/v1/dashboard/summary, which scopes each number server-side:
 * admins see the whole school, the accountant sees finance, teachers see
 * their classes, students see themselves and parents see their children.
 * Sections a role may not see are null and simply do not render.
 */

/**
 * Premium KPI card (Phase 4): a solid full-colour icon chip, a coloured
 * top accent bar, a large value and a muted hint — the same live numbers
 * as before, only the presentation changed.
 */
const STAT_TONES = {
  teal: 'bg-teal-600',
  sky: 'bg-sky-600',
  emerald: 'bg-emerald-600',
  amber: 'bg-amber-600',
  violet: 'bg-violet-600',
  rose: 'bg-rose-600',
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
  return (
    <Card className="relative min-w-0 overflow-hidden shadow-sm transition-shadow hover:shadow-md">
      <span aria-hidden="true" className={`absolute inset-x-0 top-0 h-1 ${STAT_TONES[tone]}`} />
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2 pt-4">
        <CardTitle className="text-sm font-medium">{label}</CardTitle>
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-xl text-white shadow-sm ${STAT_TONES[tone]}`}>
          <Icon className="size-5" strokeWidth={2.25} />
        </span>
      </CardHeader>
      <CardContent>
        <p className="break-words text-3xl font-extrabold tracking-tight">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </CardContent>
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

      {/* Main column: KPIs, charts, attendance, role sections. Side column:
          notifications, recent activity, quick actions. */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
      {/* Stat cards — per role. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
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

      {/* Charts — finance staff get income vs expenses; everyone with a trend gets it. */}
      <div className="grid gap-4 lg:grid-cols-2">
        {summary.incomeVsExpenses && (
          <Card className="min-w-0 shadow-sm">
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
          </Card>
        )}
        <Card className="min-w-0 shadow-sm">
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
        </Card>
        {summary.resultsDistribution && (
          <Card className="min-w-0 shadow-sm">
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
          </Card>
        )}
      </div>

      {/* Today's attendance. */}
      {(summary.todayStudentAttendance || summary.todayTeacherAttendance) && (
        <div className="grid gap-4 lg:grid-cols-2">
          {summary.todayStudentAttendance && (
            <Card className="min-w-0 shadow-sm">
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
            </Card>
          )}
          {summary.todayTeacherAttendance && (
            <Card className="min-w-0 shadow-sm">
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
            </Card>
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
            <Card className="shadow-sm">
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
            </Card>
          )}

      {/* Recent activity. */}
      {summary.activity.length > 0 && (
        <Card className="shadow-sm">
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
        </Card>
      )}

      {/* Quick actions. */}
      <Card className="shadow-sm">
        <CardHeader>
          <CardTitle>Quick actions</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {summary.quickActions.map((action) => (
            <Button key={action.href + action.label} asChild variant="outline" size="sm" className="transition-colors hover:border-accent hover:text-accent">
              <Link href={action.href}>
                {action.label} <ArrowRight className="size-4" />
              </Link>
            </Button>
          ))}
        </CardContent>
      </Card>
        </aside>
      </div>
    </div>
  );
}
