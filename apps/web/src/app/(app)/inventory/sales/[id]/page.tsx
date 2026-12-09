'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Download, Loader2 } from 'lucide-react';
import {
  INVENTORY_BILLING_TYPE_LABELS,
  INVENTORY_CHARGE_STATUS_LABELS,
  INVENTORY_SALE_STATUS_LABELS,
  formatMoney,
  type PublicInventorySale,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { chargeStatusClasses, saleStatusClasses } from '@/lib/inventory';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function SaleDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [sale, setSale] = useState<PublicInventorySale | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [working, setWorking] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [showVoid, setShowVoid] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSale(await api.getInventorySale(id));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the sale.',
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDownloadInvoice() {
    if (!sale) return;
    setWorking(true);
    setNotice(null);
    try {
      const file = await api.downloadSaleInvoice(sale.id);
      ApiClient.saveFile(file);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not download the invoice.',
      });
    } finally {
      setWorking(false);
    }
  }

  async function handleVoid() {
    if (!voidReason.trim()) {
      setNotice({ kind: 'error', message: 'Give a reason for voiding — it is audited.' });
      return;
    }
    setWorking(true);
    try {
      const updated = await api.voidInventorySale(id, { reason: voidReason.trim() });
      setSale(updated);
      setShowVoid(false);
      setNotice({ kind: 'success', message: 'Sale voided — stock returned and the invoice charge reversed.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not void the sale.',
      });
    } finally {
      setWorking(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading sale" />
      </div>
    );
  }

  if (!sale) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>Sale not found.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PrintHeader
        title={`Sale Invoice ${sale.invoiceNo}`}
        subtitle={`${sale.studentName} (${sale.admissionNo}) · ${sale.saleDate}`}
      />
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/inventory/sales" className="text-sm text-accent hover:underline">
            ← Sales &amp; issues
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">{sale.saleNo}</h2>
          <p className="text-muted-foreground">
            Invoice {sale.invoiceNo} · {sale.studentName} ({sale.admissionNo})
            {sale.className ? ` · ${sale.className}${sale.sectionName ? `-${sale.sectionName}` : ''}` : ''} ·{' '}
            {sale.saleDate}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className={cn('rounded-full px-2 py-1 text-xs font-medium', saleStatusClasses(sale.status))}>
            {INVENTORY_SALE_STATUS_LABELS[sale.status]}
          </span>
          <Button variant="outline" disabled={working} onClick={() => void handleDownloadInvoice()}>
            <Download className="size-4" /> Download invoice (PDF)
          </Button>
          <PrintButton label="Print invoice" />
          {canManage && sale.status === 'COMPLETED' && (
            <Button variant="outline" disabled={working} onClick={() => setShowVoid((v) => !v)}>
              Void sale
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {showVoid && sale.status === 'COMPLETED' && (
        <Card>
          <CardContent className="flex flex-wrap items-end gap-3 pt-6">
            <div className="min-w-64 flex-1 space-y-1">
              <Label htmlFor="void-reason">Reason for voiding</Label>
              <Input
                id="void-reason"
                placeholder="e.g. Wrong size issued — returned to stock"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Voiding returns the stock with a compensating movement and reverses the invoice
                charge. A sale whose invoice is already paid cannot be voided — refund through
                Fees instead.
              </p>
            </div>
            <Button variant="destructive" disabled={working} onClick={() => void handleVoid()}>
              {working && <Loader2 className="size-4 animate-spin" />}
              Confirm void
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total</CardDescription>
            <CardTitle className="text-2xl">{formatMoney(sale.totalMinor, currency)}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {INVENTORY_BILLING_TYPE_LABELS[sale.billingType]}
              {sale.billingType === 'DIRECT' && sale.paymentMethod ? ` · ${sale.paymentMethod}` : ''}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Invoice charge</CardDescription>
            <CardTitle className="text-2xl">
              {sale.charge ? INVENTORY_CHARGE_STATUS_LABELS[sale.charge.status] : 'None — paid directly'}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {sale.charge?.invoiceNo ? (
                <>
                  Invoice{' '}
                  <Link href={`/fees/${sale.charge.invoiceId}`} className="text-accent hover:underline">
                    {sale.charge.invoiceNo}
                  </Link>{' '}
                  · {formatMoney(sale.charge.amountMinor, currency)}
                </>
              ) : sale.charge ? (
                'Held as pending — attaches to the next invoice generated for this student.'
              ) : (
                'No charge was created for this sale.'
              )}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Issued by</CardDescription>
            <CardTitle className="text-2xl">{sale.issuedByName ?? '—'}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {sale.status === 'VOID' && sale.voidReason
                ? `Voided: ${sale.voidReason}`
                : 'Stock was deducted on issue.'}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
          <CardDescription>Unit prices were snapshotted at sale time.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 font-medium">Variant</th>
                  <th className="px-4 py-3 font-medium text-right">Qty</th>
                  <th className="px-4 py-3 font-medium text-right">Unit price</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {sale.lines.map((l) => (
                  <tr key={l.id} className="border-b last:border-0">
                    <td className="px-4 py-3">
                      <Link href={`/inventory/${l.itemId}`} className="font-medium text-accent hover:underline">
                        {l.itemName}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      {l.variantName} ({l.variantSku})
                    </td>
                    <td className="px-4 py-3 text-right">{l.quantity}</td>
                    <td className="px-4 py-3 text-right">{formatMoney(l.unitPriceMinor, currency)}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatMoney(l.amountMinor, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {sale.charge && (
        <Card>
          <CardHeader>
            <CardTitle>Charge status</CardTitle>
          </CardHeader>
          <CardContent>
            <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', chargeStatusClasses(sale.charge.status))}>
              {INVENTORY_CHARGE_STATUS_LABELS[sale.charge.status]}
            </span>
            <p className="mt-2 text-sm text-muted-foreground">
              {sale.charge.status === 'APPLIED' &&
                `Applied to invoice ${sale.charge.invoiceNo ?? ''} on ${sale.charge.appliedAt?.slice(0, 10) ?? ''}.`}
              {sale.charge.status === 'PENDING' &&
                'No open invoice existed at sale time — the next invoice generation attaches it automatically.'}
              {sale.charge.status === 'REVERSED' &&
                `Reversed on ${sale.charge.reversedAt?.slice(0, 10) ?? ''} when the sale was voided.`}
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
