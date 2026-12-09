'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Ban, Loader2, Plus } from 'lucide-react';
import {
  PURCHASE_STATUSES,
  PURCHASE_STATUS_LABELS,
  formatMoney,
  type Paginated,
  type PublicPurchase,
  type PublicVendor,
  type PurchaseStatus,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useReason } from '@/components/ui/reason-dialog';
import { purchaseStatusClasses } from '@/lib/inventory';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;

export default function PurchasesPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const { askReason, dialog: reasonDialog } = useReason();

  /** Phase 4 — row actions: cancelling a pending purchase needs an audited reason. */
  async function handleCancel(p: PublicPurchase) {
    const reason = await askReason({
      title: `Cancel purchase ${p.purchaseNo}?`,
      description: `${p.vendorName} · ${formatMoney(p.totalMinor, currency)} · a cancelled purchase never reaches stock.`,
      confirmLabel: 'Cancel purchase',
    });
    if (reason === null) return;
    setError(null);
    try {
      await api.cancelPurchase(p.id, reason);
      void load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not cancel the purchase.');
    }
  }

  const [purchases, setPurchases] = useState<PublicPurchase[]>([]);
  const [vendors, setVendors] = useState<PublicVendor[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [vendorFilter, setVendorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<PurchaseStatus | ''>('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result: Paginated<PublicPurchase> = await api.listPurchases({
        vendorId: vendorFilter || undefined,
        status: statusFilter || undefined,
        from: fromFilter || undefined,
        to: toFilter || undefined,
        page,
        pageSize: PAGE_SIZE,
      });
      setPurchases(result.data);
      setTotal(result.meta.total);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load purchases.');
    } finally {
      setLoading(false);
    }
  }, [vendorFilter, statusFilter, fromFilter, toFilter, page]);

  useEffect(() => {
    api.listVendors().then(setVendors).catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetFilters() {
    setVendorFilter('');
    setStatusFilter('');
    setFromFilter('');
    setToFilter('');
    setPage(1);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/inventory" className="text-sm text-accent hover:underline">
            ← Inventory
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">Purchases</h2>
          <p className="text-muted-foreground">
            Stock arrives only when a purchase is received — pending purchases change nothing.
          </p>
        </div>
        {canManage && (
          <Button asChild>
            <Link href="/inventory/purchases/new">
              <Plus className="size-4" /> New purchase
            </Link>
          </Button>
        )}
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="space-y-1">
            <Label htmlFor="filter-vendor">Vendor</Label>
            <select
              id="filter-vendor"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={vendorFilter}
              onChange={(e) => {
                setVendorFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All vendors</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="filter-status">Status</Label>
            <select
              id="filter-status"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as PurchaseStatus | '');
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {PURCHASE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {PURCHASE_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="filter-from">From</Label>
            <Input
              id="filter-from"
              type="date"
              value={fromFilter}
              onChange={(e) => {
                setFromFilter(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="filter-to">To</Label>
            <Input
              id="filter-to"
              type="date"
              value={toFilter}
              onChange={(e) => {
                setToFilter(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <Button variant="ghost" onClick={resetFilters}>
            Clear filters
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading purchases" />
            </div>
          ) : purchases.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No purchases match these filters.{' '}
              {canManage && (
                <Link href="/inventory/purchases/new" className="text-accent hover:underline">
                  Record the first one.
                </Link>
              )}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left">
                      <th className="px-4 py-3 font-medium">Purchase</th>
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Vendor</th>
                      <th className="px-4 py-3 font-medium">Items</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Total</th>
                      <th className="px-4 py-3 text-right font-medium print-hidden-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchases.map((p) => (
                      <tr key={p.id} className="border-b last:border-0">
                        <td className="px-4 py-3">
                          <Link href={`/inventory/purchases/${p.id}`} className="font-medium text-accent hover:underline">
                            {p.purchaseNo}
                          </Link>
                          {p.reference && <div className="text-xs text-muted-foreground">{p.reference}</div>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">{p.purchaseDate}</td>
                        <td className="px-4 py-3">{p.vendorName}</td>
                        <td className="px-4 py-3">
                          {p.lines.map((l) => `${l.itemName} (${l.variantName}) × ${l.quantity}`).join(', ')}
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', purchaseStatusClasses(p.status))}>
                            {PURCHASE_STATUS_LABELS[p.status]}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-medium">{formatMoney(p.totalMinor, currency)}</td>
                        <td className="print-hidden-col px-4 py-3">
                          <div className="flex justify-end gap-1">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/inventory/purchases/${p.id}`}>View</Link>
                            </Button>
                            {canManage && p.status === 'PENDING' && (
                              <Button variant="ghost" size="sm" onClick={() => void handleCancel(p)}>
                                <Ban className="size-4" /> Cancel
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  Page {page} of {totalPages} · {total} purchase{total === 1 ? '' : 's'}
                </span>
                <span className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage(page + 1)}
                  >
                    Next
                  </Button>
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      {reasonDialog}
    </div>
  );
}
