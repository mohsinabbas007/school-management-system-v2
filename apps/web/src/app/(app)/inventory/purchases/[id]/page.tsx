'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  PURCHASE_STATUS_LABELS,
  formatMoney,
  type PublicPurchase,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { purchaseStatusClasses } from '@/lib/inventory';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function PurchaseDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [purchase, setPurchase] = useState<PublicPurchase | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [working, setWorking] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [showCancel, setShowCancel] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setPurchase(await api.getPurchase(id));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the purchase.',
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleReceive() {
    setWorking(true);
    try {
      const updated = await api.receivePurchase(id);
      setPurchase(updated);
      setNotice({ kind: 'success', message: 'Purchase received — stock increased.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not receive the purchase.',
      });
    } finally {
      setWorking(false);
    }
  }

  async function handleCancel() {
    if (!cancelReason.trim()) {
      setNotice({ kind: 'error', message: 'Give a reason for cancelling — it is audited.' });
      return;
    }
    setWorking(true);
    try {
      const updated = await api.cancelPurchase(id, cancelReason.trim());
      setPurchase(updated);
      setShowCancel(false);
      setNotice({ kind: 'success', message: 'Purchase cancelled.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not cancel the purchase.',
      });
    } finally {
      setWorking(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading purchase" />
      </div>
    );
  }

  if (!purchase) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>Purchase not found.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/inventory/purchases" className="text-sm text-accent hover:underline">
            ← Purchases
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">{purchase.purchaseNo}</h2>
          <p className="text-muted-foreground">
            {purchase.vendorName} · {purchase.purchaseDate}
            {purchase.reference ? ` · Ref ${purchase.reference}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className={cn('rounded-full px-2 py-1 text-xs font-medium', purchaseStatusClasses(purchase.status))}>
            {PURCHASE_STATUS_LABELS[purchase.status]}
          </span>
          {canManage && purchase.status === 'PENDING' && (
            <>
              <Button disabled={working} onClick={() => void handleReceive()}>
                {working && <Loader2 className="size-4 animate-spin" />}
                Receive — add to stock
              </Button>
              <Button variant="outline" disabled={working} onClick={() => setShowCancel((v) => !v)}>
                Cancel
              </Button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {showCancel && purchase.status === 'PENDING' && (
        <Card>
          <CardContent className="flex flex-wrap items-end gap-3 pt-6">
            <div className="min-w-64 flex-1 space-y-1">
              <Label htmlFor="cancel-reason">Reason for cancelling</Label>
              <Input
                id="cancel-reason"
                placeholder="e.g. Supplier could not deliver"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </div>
            <Button variant="destructive" disabled={working} onClick={() => void handleCancel()}>
              {working && <Loader2 className="size-4 animate-spin" />}
              Confirm cancel
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total</CardDescription>
            <CardTitle className="text-2xl">{formatMoney(purchase.totalMinor, currency)}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{purchase.lines.length} line{purchase.lines.length === 1 ? '' : 's'}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Received</CardDescription>
            <CardTitle className="text-2xl">{purchase.receivedAt ? purchase.receivedAt.slice(0, 10) : 'Not yet'}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {purchase.receivedByName ? `Received by ${purchase.receivedByName}` : 'Stock changes only on receipt.'}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Recorded by</CardDescription>
            <CardTitle className="text-2xl">{purchase.createdByName ?? '—'}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{purchase.notes ?? 'No notes.'}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
          <CardDescription>Unit costs become each variant&apos;s last purchase cost on receipt.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-4 py-3 font-medium">Item</th>
                  <th className="px-4 py-3 font-medium">Variant</th>
                  <th className="px-4 py-3 font-medium text-right">Qty</th>
                  <th className="px-4 py-3 font-medium text-right">Unit cost</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {purchase.lines.map((l) => (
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
                    <td className="px-4 py-3 text-right">{formatMoney(l.unitCostMinor, currency)}</td>
                    <td className="px-4 py-3 text-right font-medium">{formatMoney(l.amountMinor, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
