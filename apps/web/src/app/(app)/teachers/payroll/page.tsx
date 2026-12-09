'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus } from 'lucide-react';
import {
  PAYROLL_RUN_STATUS_LABELS,
  formatMoney,
  type PayrollReport,
  type PublicPayrollRun,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';
import { MONTH_NAMES, monthYearLabel, payrollRunStatusClasses } from '@/lib/teachers';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const now = new Date();
const CURRENT_MONTH = now.getMonth() + 1;
const CURRENT_YEAR = now.getFullYear();

export default function PayrollPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canPayroll =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const isTeacher = user?.role === 'TEACHER';

  const [runs, setRuns] = useState<PublicPayrollRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [report, setReport] = useState<PayrollReport | null>(null);
  const [reportMonth, setReportMonth] = useState(CURRENT_MONTH);
  const [reportYear, setReportYear] = useState(CURRENT_YEAR);

  const [genMonth, setGenMonth] = useState(CURRENT_MONTH);
  const [genYear, setGenYear] = useState(CURRENT_YEAR);
  const [generating, setGenerating] = useState(false);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listPayrollRuns({ pageSize: 20 });
      setRuns(result.data);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load payroll runs.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const loadReport = useCallback(async () => {
    try {
      const result = await api.getPayrollReport(reportMonth, reportYear);
      setReport(result);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the report.',
      });
    }
  }, [reportMonth, reportYear]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function handleGenerate() {
    setGenerating(true);
    setNotice(null);
    try {
      const { run, created } = await api.generatePayroll({ month: genMonth, year: genYear });
      setNotice({
        kind: 'success',
        message: created
          ? `Payroll for ${monthYearLabel(genMonth, genYear)} generated — ${run.payslips.length} payslips, ${run.skipped.length} skipped without a salary structure.`
          : `Payroll for ${monthYearLabel(genMonth, genYear)} already exists — showing the existing run.`,
      });
      await loadRuns();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not generate payroll.',
      });
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Payroll</h1>
        <p className="text-sm text-muted-foreground">
          Monthly runs. Generation is idempotent — re-running a month never duplicates payslips.
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {canPayroll && (
        <Card>
          <CardHeader>
            <CardTitle>Generate payroll</CardTitle>
            <CardDescription>
              One run per month. Every active teacher with a salary structure gets a payslip.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="month">Month</Label>
              <select
                id="month"
                className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={genMonth}
                onChange={(e) => setGenMonth(Number(e.target.value))}
              >
                {MONTH_NAMES.map((name, i) => (
                  <option key={i + 1} value={i + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="year">Year</Label>
              <Input
                id="year"
                type="number"
                className="w-28"
                value={genYear}
                onChange={(e) => setGenYear(Number(e.target.value))}
              />
            </div>
            <Button onClick={handleGenerate} disabled={generating}>
              {generating && <Loader2 className="mr-2 size-4 animate-spin" />}
              <Plus className="mr-2 size-4" /> Generate payroll
            </Button>
          </CardContent>
        </Card>
      )}

      {isTeacher && (
        <Card>
          <CardHeader>
            <CardTitle>Your payslips</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Find your slips on your{' '}
              <Link href="/teachers" className="text-primary hover:underline">
                teacher profile
              </Link>{' '}
              — or open a run below to see your slip for that month.
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Payroll runs</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading runs…
            </p>
          ) : runs.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No payroll runs yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Month</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Payslips</th>
                    <th className="py-2 pr-3 font-medium">Gross</th>
                    <th className="py-2 pr-3 font-medium">Net</th>
                    <th className="py-2 pr-3 font-medium">Paid</th>
                    <th className="py-2 pr-3 font-medium">Outstanding</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/teachers/payroll/${r.id}`} className="font-medium text-primary hover:underline">
                          {monthYearLabel(r.month, r.year)}
                        </Link>
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={cn(
                            'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                            payrollRunStatusClasses(r.status),
                          )}
                        >
                          {PAYROLL_RUN_STATUS_LABELS[r.status]}
                        </span>
                      </td>
                      <td className="py-2 pr-3">{r.payslipCount}</td>
                      <td className="py-2 pr-3">{formatMoney(r.grossMinor, currency)}</td>
                      <td className="py-2 pr-3">{formatMoney(r.netMinor, currency)}</td>
                      <td className="py-2 pr-3">{formatMoney(r.paidMinor, currency)}</td>
                      <td className="py-2 pr-3">{formatMoney(r.outstandingMinor, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Monthly report</CardTitle>
          <CardDescription>Totals, by payment status, and advances outstanding.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="report-month">Month</Label>
              <select
                id="report-month"
                className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
                value={reportMonth}
                onChange={(e) => setReportMonth(Number(e.target.value))}
              >
                {MONTH_NAMES.map((name, i) => (
                  <option key={i + 1} value={i + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="report-year">Year</Label>
              <Input
                id="report-year"
                type="number"
                className="w-28"
                value={reportYear}
                onChange={(e) => setReportYear(Number(e.target.value))}
              />
            </div>
          </div>
          {report ? (
            <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Gross</p>
                <p className="text-lg font-semibold">{formatMoney(report.grossMinor, currency)}</p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Net</p>
                <p className="text-lg font-semibold">{formatMoney(report.netMinor, currency)}</p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Paid</p>
                <p className="text-lg font-semibold">{formatMoney(report.paidMinor, currency)}</p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Outstanding</p>
                <p className="text-lg font-semibold">{formatMoney(report.outstandingMinor, currency)}</p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">By status</p>
                <p>
                  Unpaid {report.unpaidCount} · Partial {report.partialCount} · Paid{' '}
                  {report.paidCount}
                </p>
              </div>
              <div className="rounded-md border p-3">
                <p className="text-muted-foreground">Advances outstanding</p>
                <p className="text-lg font-semibold">{formatMoney(report.advancesOutstandingMinor, currency)}</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No report for that month yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
