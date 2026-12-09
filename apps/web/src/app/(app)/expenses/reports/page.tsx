'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import {
  formatMoney,
  PAYMENT_METHOD_LABELS,
  type ExpenseMonthlyReport,
  type ExpenseYearlyReport,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useSchoolName, useSettings } from '@/lib/settings-context';

type Notice = { kind: 'success' | 'error'; message: string } | null;
type Scope = 'monthly' | 'yearly';

function currentYear(): number {
  return new Date().getFullYear();
}

function currentMonth(): number {
  return new Date().getMonth() + 1;
}

/** Proportional bar for a totals table (no chart library — clean CSS bars). */
function ShareBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-24 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-muted-foreground">{pct}%</span>
    </div>
  );
}

export default function ExpenseReportsPage() {
  const { settings } = useSettings();
  const schoolName = useSchoolName();
  const currency = settings?.currency ?? 'USD';

  const [scope, setScope] = useState<Scope>('monthly');
  const [year, setYear] = useState(currentYear());
  const [month, setMonth] = useState(currentMonth());
  const [monthly, setMonthly] = useState<ExpenseMonthlyReport | null>(null);
  const [yearly, setYearly] = useState<ExpenseYearlyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (scope === 'monthly') {
        setMonthly(await api.getMonthlyExpenseReport({ year, month }));
      } else {
        setYearly(await api.getYearlyExpenseReport({ year }));
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the expense report.',
      });
    } finally {
      setLoading(false);
    }
  }, [scope, year, month]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleExport(format: 'xlsx' | 'csv') {
    setExporting(true);
    try {
      ApiClient.saveFile(
        scope === 'monthly'
          ? await api.downloadMonthlyExpenseReport({ year, month, format })
          : await api.downloadYearlyExpenseReport({ year, format }),
      );
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not export the report.',
      });
    } finally {
      setExporting(false);
    }
  }

  const report = scope === 'monthly' ? monthly : yearly;
  const periodLabel =
    scope === 'monthly'
      ? `${year}-${String(month).padStart(2, '0')}`
      : `${year}`;
  const maxCategory = Math.max(0, ...(report?.byCategory.map((c) => c.totalMinor) ?? [0]));
  const maxVendor = Math.max(0, ...(report?.byVendor.map((v) => v.totalMinor) ?? [0]));
  const maxMonth = Math.max(0, ...(yearly?.byMonth.map((m) => m.totalMinor) ?? [0]));

  return (
    <div className="space-y-6">
      {/* Paper header — only visible on the printout. */}
      <div className="print-only">
        <h1 className="text-xl font-bold">{schoolName}</h1>
        <p className="text-sm font-semibold">Expense report — {periodLabel}</p>
        <p className="text-sm">Printed {new Date().toLocaleDateString()}</p>
        <hr className="my-3 border-black" />
      </div>

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/expenses" className="text-sm text-accent hover:underline">
            ← Expenses
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">Expense reports</h2>
          <p className="text-muted-foreground">
            Approved and paid expenses only — pending, rejected and void rows never count in a total.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintButton label="Print report" />
          <Button
            variant="outline"
            disabled={!report || exporting}
            onClick={() => void handleExport('xlsx')}
          >
            {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            Excel
          </Button>
          <Button variant="outline" disabled={!report || exporting} onClick={() => void handleExport('csv')}>
            CSV
          </Button>
        </div>
      </div>

      {notice && (
        <Alert variant="destructive" className="no-print">
          <AlertTriangle className="size-4" />
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card className="no-print">
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="space-y-1">
            <Label htmlFor="report-scope">Report</Label>
            <select
              id="report-scope"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={scope}
              onChange={(e) => setScope(e.target.value as Scope)}
            >
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-year">Year</Label>
            <Input
              id="report-year"
              type="number"
              min={2000}
              max={2100}
              value={year}
              onChange={(e) => setYear(Number(e.target.value) || currentYear())}
            />
          </div>
          {scope === 'monthly' && (
            <div className="space-y-1">
              <Label htmlFor="report-month">Month</Label>
              <select
                id="report-month"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={i + 1}>
                    {new Date(2000, i, 1).toLocaleString('en-US', { month: 'long' })}
                  </option>
                ))}
              </select>
            </div>
          )}
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center justify-center py-16" role="status">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading report" />
        </div>
      ) : report ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Total spent ({periodLabel})</CardDescription>
                <CardTitle className="text-2xl">{formatMoney(report.totalMinor, currency)}</CardTitle>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Expenses counted</CardDescription>
                <CardTitle className="text-2xl">{report.expenseCount}</CardTitle>
              </CardHeader>
            </Card>
          </div>

          {scope === 'yearly' && yearly && (
            <Card>
              <CardHeader>
                <CardTitle>By month</CardTitle>
                <CardDescription>Twelve months, zero-filled — the same series feeds the dashboard chart.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50 text-left">
                        <th className="px-4 py-3 font-medium">Month</th>
                        <th className="px-4 py-3 font-medium">Share</th>
                        <th className="px-4 py-3 font-medium text-right">Total</th>
                        <th className="px-4 py-3 font-medium text-right">Expenses</th>
                      </tr>
                    </thead>
                    <tbody>
                      {yearly.byMonth.map((m) => (
                        <tr key={m.month} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{m.month}</td>
                          <td className="px-4 py-3">
                            <ShareBar value={m.totalMinor} max={maxMonth} />
                          </td>
                          <td className="px-4 py-3 text-right">{formatMoney(m.totalMinor, currency)}</td>
                          <td className="px-4 py-3 text-right">{m.expenseCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>By category</CardTitle>
            </CardHeader>
            <CardContent>
              {report.byCategory.length === 0 ? (
                <p className="text-sm text-muted-foreground">No approved or paid expenses in this period.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50 text-left">
                        <th className="px-4 py-3 font-medium">Category</th>
                        <th className="px-4 py-3 font-medium">Share</th>
                        <th className="px-4 py-3 font-medium text-right">Total</th>
                        <th className="px-4 py-3 font-medium text-right">Expenses</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byCategory.map((c) => (
                        <tr key={c.categoryId} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{c.categoryName}</td>
                          <td className="px-4 py-3">
                            <ShareBar value={c.totalMinor} max={maxCategory} />
                          </td>
                          <td className="px-4 py-3 text-right">{formatMoney(c.totalMinor, currency)}</td>
                          <td className="px-4 py-3 text-right">{c.expenseCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>By vendor</CardTitle>
              </CardHeader>
              <CardContent>
                {report.byVendor.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No vendor expenses in this period.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50 text-left">
                          <th className="px-4 py-3 font-medium">Vendor</th>
                          <th className="px-4 py-3 font-medium">Share</th>
                          <th className="px-4 py-3 font-medium text-right">Total</th>
                          <th className="px-4 py-3 font-medium text-right">Expenses</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.byVendor.map((v) => (
                          <tr key={v.vendorId} className="border-b last:border-0">
                            <td className="px-4 py-3 font-medium">{v.vendorName}</td>
                            <td className="px-4 py-3">
                              <ShareBar value={v.totalMinor} max={maxVendor} />
                            </td>
                            <td className="px-4 py-3 text-right">{formatMoney(v.totalMinor, currency)}</td>
                            <td className="px-4 py-3 text-right">{v.expenseCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {scope === 'monthly' && monthly && (
              <Card>
                <CardHeader>
                  <CardTitle>By payment method</CardTitle>
                </CardHeader>
                <CardContent>
                  {monthly.byPaymentMethod.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No expenses in this period.</p>
                  ) : (
                    <div className="overflow-x-auto rounded-md border">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b bg-muted/50 text-left">
                            <th className="px-4 py-3 font-medium">Method</th>
                            <th className="px-4 py-3 font-medium text-right">Total</th>
                            <th className="px-4 py-3 font-medium text-right">Expenses</th>
                          </tr>
                        </thead>
                        <tbody>
                          {monthly.byPaymentMethod.map((m) => (
                            <tr key={m.method} className="border-b last:border-0">
                              <td className="px-4 py-3 font-medium">{PAYMENT_METHOD_LABELS[m.method]}</td>
                              <td className="px-4 py-3 text-right">{formatMoney(m.totalMinor, currency)}</td>
                              <td className="px-4 py-3 text-right">{m.expenseCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}
