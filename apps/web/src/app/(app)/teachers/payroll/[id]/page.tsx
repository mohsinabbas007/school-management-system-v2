'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Download, Loader2 } from 'lucide-react';
import {
  PAYROLL_RUN_STATUS_LABELS,
  PAYSLIP_STATUS_LABELS,
  formatMoney,
  type PublicPayrollRunDetail,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { PrintButton } from '@/components/ui/print-button';
import { ApiClient, api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';
import { monthYearLabel, payrollRunStatusClasses, payslipStatusClasses } from '@/lib/teachers';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function PayrollRunPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canPayroll =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const isApprover = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const [run, setRun] = useState<PublicPayrollRunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState(false);

  const [payAmounts, setPayAmounts] = useState<Record<string, string>>({});
  const [payMethods, setPayMethods] = useState<Record<string, 'CASH' | 'CARD' | 'BANK' | 'ONLINE'>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRun(await api.getPayrollRun(id));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the payroll run.',
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function refresh() {
    await load();
  }

  async function handleApprove() {
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.approvePayrollRun(id);
      setRun(updated);
      setNotice({ kind: 'success', message: 'Run approved — payments can now be recorded.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not approve the run.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleReopen() {
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.reopenPayrollRun(id);
      setRun(updated);
      setNotice({ kind: 'success', message: 'Run reopened to draft.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not reopen the run.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (
      !(await confirm({
        title: 'Delete this draft run?',
        description: 'Advance balances recovered in it are restored. This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await api.deletePayrollRun(id);
      window.location.href = '/teachers/payroll';
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the run.',
      });
      setBusy(false);
    }
  }

  async function handlePay(payslipId: string, amountMinor: number) {
    setBusy(true);
    setNotice(null);
    try {
      await api.recordPayrollPayment(payslipId, {
        amountMinor,
        method: payMethods[payslipId] ?? 'BANK',
      });
      setNotice({ kind: 'success', message: 'Payment recorded.' });
      await refresh();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not record the payment.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload(payslipId: string) {
    try {
      ApiClient.saveFile(await api.downloadPayslip(payslipId));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not download the slip.',
      });
    }
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading payroll run…
      </p>
    );
  }

  if (!run) {
    return (
      <Alert variant="destructive">
        <AlertDescription>Payroll run not found.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Payroll — {monthYearLabel(run.month, run.year)}</h1>
          <p className="text-sm text-muted-foreground">
            Gross {formatMoney(run.grossMinor, currency)} · Net {formatMoney(run.netMinor, currency)} ·
            Paid {formatMoney(run.paidMinor, currency)} · Outstanding{' '}
            {formatMoney(run.outstandingMinor, currency)}
          </p>
        </div>
        <div className="no-print flex gap-2">
          <span
            className={cn(
              'inline-flex rounded-full px-2 py-1 text-xs font-medium',
              payrollRunStatusClasses(run.status),
            )}
          >
            {PAYROLL_RUN_STATUS_LABELS[run.status]}
          </span>
          <PrintButton label="Print run" />
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'} className="no-print">
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}
      {dialog}

      {run.skipped.length > 0 && (
        <Alert>
          <AlertDescription>
            Skipped (no salary structure):{' '}
            {run.skipped.map((s) => `${s.firstName} ${s.lastName}`).join(', ')}.
          </AlertDescription>
        </Alert>
      )}

      {canPayroll && (
        <div className="no-print flex flex-wrap gap-2">
          {run.status === 'DRAFT' && isApprover && (
            <Button onClick={handleApprove} disabled={busy}>
              Approve run
            </Button>
          )}
          {run.status === 'APPROVED' && isApprover && (
            <Button variant="outline" onClick={handleReopen} disabled={busy}>
              Reopen to draft
            </Button>
          )}
          {run.status === 'DRAFT' && (
            <Button variant="destructive" onClick={handleDelete} disabled={busy}>
              Delete draft
            </Button>
          )}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Payslips</CardTitle>
          <CardDescription>
            Payments can only be recorded on an approved run. Overpayment is rejected.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {run.payslips.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No payslips in this run.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Slip</th>
                    <th className="py-2 pr-3 font-medium">Teacher</th>
                    <th className="py-2 pr-3 font-medium">Gross</th>
                    <th className="py-2 pr-3 font-medium">Deductions</th>
                    <th className="py-2 pr-3 font-medium">Advance</th>
                    <th className="py-2 pr-3 font-medium">Net</th>
                    <th className="py-2 pr-3 font-medium">Paid</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 font-medium">Pay</th>
                  </tr>
                </thead>
                <tbody>
                  {run.payslips.map((p) => {
                    const remaining = p.netMinor - p.paidMinor;
                    return (
                      <tr key={p.id} className="border-b last:border-0">
                        <td className="py-2 pr-3">
                          <Link href={`/teachers/payslips/${p.id}`} className="font-medium text-primary hover:underline">
                            {p.slipNo}
                          </Link>
                        </td>
                        <td className="py-2 pr-3">
                          <Link href={`/teachers/${p.staffProfileId}`} className="hover:underline">
                            {p.firstName} {p.lastName}
                          </Link>
                        </td>
                        <td className="py-2 pr-3">{formatMoney(p.grossMinor, currency)}</td>
                        <td className="py-2 pr-3">{formatMoney(p.deductionsMinor, currency)}</td>
                        <td className="py-2 pr-3">{formatMoney(p.advanceRecoveredMinor, currency)}</td>
                        <td className="py-2 pr-3">{formatMoney(p.netMinor, currency)}</td>
                        <td className="py-2 pr-3">{formatMoney(p.paidMinor, currency)}</td>
                        <td className="py-2 pr-3">
                          <span
                            className={cn(
                              'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                              payslipStatusClasses(p.status),
                            )}
                          >
                            {PAYSLIP_STATUS_LABELS[p.status]}
                          </span>
                        </td>
                        <td className="py-2 pr-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button variant="ghost" size="icon" aria-label="Download slip" onClick={() => handleDownload(p.id)}>
                              <Download className="size-4" />
                            </Button>
                            {canPayroll && run.status === 'APPROVED' && remaining > 0 && (
                              <>
                                <Input
                                  aria-label={`Payment amount for ${p.slipNo} (minor units)`}
                                  className="h-8 w-28"
                                  inputMode="numeric"
                                  placeholder={`≤ ${remaining}`}
                                  value={payAmounts[p.id] ?? ''}
                                  onChange={(e) => setPayAmounts((prev) => ({ ...prev, [p.id]: e.target.value }))}
                                />
                                <select
                                  aria-label="Payment method"
                                  className="flex h-8 rounded-md border border-input bg-background px-2 text-xs"
                                  value={payMethods[p.id] ?? 'BANK'}
                                  onChange={(e) =>
                                    setPayMethods((prev) => ({
                                      ...prev,
                                      [p.id]: e.target.value as 'CASH' | 'CARD' | 'BANK' | 'ONLINE',
                                    }))
                                  }
                                >
                                  <option value="BANK">Bank transfer</option>
                                  <option value="CASH">Cash</option>
                                  <option value="CARD">Card</option>
                                  <option value="ONLINE">Online</option>
                                </select>
                                <Button
                                  size="sm"
                                  disabled={busy || !payAmounts[p.id]}
                                  onClick={() => handlePay(p.id, Number(payAmounts[p.id]))}
                                >
                                  Pay
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
