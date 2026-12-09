'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Download, Loader2 } from 'lucide-react';
import {
  PAYMENT_METHOD_LABELS,
  PAYSLIP_STATUS_LABELS,
  formatMoney,
  type PublicPayrollPayment,
  type PublicPayslip,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { ApiClient, api, ApiClientError } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';
import { monthYearLabel, payslipStatusClasses } from '@/lib/teachers';
import { cn } from '@/lib/utils';

export default function PayslipPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  // Phase 7 — payment dates rendered as raw ISO timestamps on the printed
  // slip (e.g. "2026-12-09T16:16:00.727Z"); show a plain date instead.
  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

  const [slip, setSlip] = useState<PublicPayslip | null>(null);
  const [payments, setPayments] = useState<PublicPayrollPayment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.getPayslip(id);
      setSlip(result.payslip);
      setPayments(result.payments);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the salary slip.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDownload() {
    if (!slip) return;
    try {
      ApiClient.saveFile(await api.downloadPayslip(slip.id));
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not download the slip.');
    }
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading salary slip…
      </p>
    );
  }

  if (!slip) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error ?? 'Salary slip not found.'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PrintHeader
        title={`Salary slip — ${slip.slipNo}`}
        subtitle={`${slip.firstName} ${slip.lastName} · ${monthYearLabel(slip.month, slip.year)}`}
      />
      <div className="no-print flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Salary slip — {slip.slipNo}</h1>
          <p className="text-sm text-muted-foreground">
            <Link href={`/teachers/${slip.staffProfileId}`} className="text-primary hover:underline">
              {slip.firstName} {slip.lastName}
            </Link>{' '}
            · {monthYearLabel(slip.month, slip.year)} ·{' '}
            <span
              className={cn(
                'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                payslipStatusClasses(slip.status),
              )}
            >
              {PAYSLIP_STATUS_LABELS[slip.status]}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleDownload}>
            <Download className="mr-2 size-4" /> Download PDF
          </Button>
          <PrintButton label="Print slip" />
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{settings?.schoolName ?? '[School Name]'}</CardTitle>
          <CardDescription>
            Salary slip for {monthYearLabel(slip.month, slip.year)} · Slip no. {slip.slipNo}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <p className="font-medium">Earnings</p>
              <div className="flex justify-between border-b py-1">
                <span>Basic salary</span>
                <span>{formatMoney(slip.baseMinor, currency)}</span>
              </div>
              {slip.allowances.map((c, i) => (
                <div key={i} className="flex justify-between border-b py-1">
                  <span>{c.name}</span>
                  <span>{formatMoney(c.amountMinor, currency)}</span>
                </div>
              ))}
              <div className="flex justify-between py-1 font-medium">
                <span>Gross pay</span>
                <span>{formatMoney(slip.grossMinor, currency)}</span>
              </div>
            </div>
            <div className="space-y-2">
              <p className="font-medium">Deductions</p>
              {slip.deductions.length === 0 && <p className="text-muted-foreground">No deductions.</p>}
              {slip.deductions.map((c, i) => (
                <div key={i} className="flex justify-between border-b py-1">
                  <span>{c.name}</span>
                  <span>− {formatMoney(c.amountMinor, currency)}</span>
                </div>
              ))}
              <div className="flex justify-between border-b py-1">
                <span>Advance recovery</span>
                <span>− {formatMoney(slip.advanceRecoveredMinor, currency)}</span>
              </div>
              <div className="flex justify-between py-1 font-medium">
                <span>Total deductions</span>
                <span>− {formatMoney(slip.deductionsMinor + slip.advanceRecoveredMinor, currency)}</span>
              </div>
            </div>
          </div>

          <div className="flex justify-between rounded-md bg-muted/50 p-3 text-base font-semibold">
            <span>Net pay</span>
            <span>{formatMoney(slip.netMinor, currency)}</span>
          </div>
          <div className="flex justify-between text-muted-foreground">
            <span>Paid</span>
            <span>
              {formatMoney(slip.paidMinor, currency)}
              {slip.paidAt ? ` · last payment ${formatDate(slip.paidAt)}` : ''}
            </span>
          </div>

          {payments.length > 0 && (
            <div>
              <p className="mb-2 font-medium">Payments</p>
              <ul className="space-y-1">
                {payments.map((p) => (
                  <li key={p.id} className="flex justify-between border-b py-1">
                    <span>
                      {formatDate(p.createdAt)} · {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                      {p.reference ? ` · ${p.reference}` : ''}
                    </span>
                    <span>{formatMoney(p.amountMinor, currency)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
