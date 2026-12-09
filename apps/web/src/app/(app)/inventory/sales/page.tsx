'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Ban, Loader2, Plus } from 'lucide-react';
import {
  INVENTORY_BILLING_TYPES,
  INVENTORY_BILLING_TYPE_LABELS,
  INVENTORY_SALE_STATUSES,
  INVENTORY_SALE_STATUS_LABELS,
  formatMoney,
  type InventoryBillingType,
  type InventorySaleStatus,
  type Paginated,
  type PublicClass,
  type PublicInventorySale,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useReason } from '@/components/ui/reason-dialog';
import { chargeStatusClasses, saleStatusClasses } from '@/lib/inventory';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;

export default function SalesPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const { askReason, dialog: reasonDialog } = useReason();

  /** Phase 4 — row actions: voiding a completed sale needs an audited reason. */
  async function handleVoid(s: PublicInventorySale) {
    const reason = await askReason({
      title: `Void sale ${s.saleNo}?`,
      description: `${s.studentName} · ${formatMoney(s.totalMinor, currency)} · stock is returned and the sale is kept for history, marked VOID.`,
      confirmLabel: 'Void sale',
    });
    if (reason === null) return;
    setError(null);
    try {
      await api.voidInventorySale(s.id, { reason });
      void load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not void the sale.');
    }
  }

  const [sales, setSales] = useState<PublicInventorySale[]>([]);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [classFilter, setClassFilter] = useState('');
  const [billingFilter, setBillingFilter] = useState<InventoryBillingType | ''>('');
  const [statusFilter, setStatusFilter] = useState<InventorySaleStatus | ''>('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result: Paginated<PublicInventorySale> = await api.listInventorySales({
        classId: classFilter || undefined,
        billingType: billingFilter || undefined,
        status: statusFilter || undefined,
        from: fromFilter || undefined,
        to: toFilter || undefined,
        page,
        pageSize: PAGE_SIZE,
      });
      setSales(result.data);
      setTotal(result.meta.total);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load sales.');
    } finally {
      setLoading(false);
    }
  }, [classFilter, billingFilter, statusFilter, fromFilter, toFilter, page]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetFilters() {
    setClassFilter('');
    setBillingFilter('');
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
          <h2 className="text-2xl font-semibold tracking-tight">Sales &amp; issues</h2>
          <p className="text-muted-foreground">
            Items issued to students — paid directly, or charged to the student&apos;s fee invoice.
          </p>
        </div>
        {canManage && (
          <Button asChild>
            <Link href="/inventory/sales/new">
              <Plus className="size-4" /> New sale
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
            <Label htmlFor="filter-class">Class</Label>
            <select
              id="filter-class"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={classFilter}
              onChange={(e) => {
                setClassFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="filter-billing">Billing</Label>
            <select
              id="filter-billing"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={billingFilter}
              onChange={(e) => {
                setBillingFilter(e.target.value as InventoryBillingType | '');
                setPage(1);
              }}
            >
              <option value="">All</option>
              {INVENTORY_BILLING_TYPES.map((t) => (
                <option key={t} value={t}>
                  {INVENTORY_BILLING_TYPE_LABELS[t]}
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
                setStatusFilter(e.target.value as InventorySaleStatus | '');
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {INVENTORY_SALE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {INVENTORY_SALE_STATUS_LABELS[s]}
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
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading sales" />
            </div>
          ) : sales.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No sales match these filters.{' '}
              {canManage && (
                <Link href="/inventory/sales/new" className="text-accent hover:underline">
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
                      <th className="px-4 py-3 font-medium">Sale</th>
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Student</th>
                      <th className="px-4 py-3 font-medium">Items</th>
                      <th className="px-4 py-3 font-medium">Billing</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Total</th>
                      <th className="px-4 py-3 text-right font-medium print-hidden-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales.map((s) => (
                      <tr key={s.id} className="border-b last:border-0">
                        <td className="px-4 py-3">
                          <Link href={`/inventory/sales/${s.id}`} className="font-medium text-accent hover:underline">
                            {s.saleNo}
                          </Link>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">{s.saleDate}</td>
                        <td className="px-4 py-3">
                          {s.studentName}
                          <div className="text-xs text-muted-foreground">
                            {s.admissionNo}
                            {s.className ? ` · ${s.className}${s.sectionName ? `-${s.sectionName}` : ''}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          {s.lines.map((l) => `${l.itemName} (${l.variantName}) × ${l.quantity}`).join(', ')}
                        </td>
                        <td className="px-4 py-3">
                          {INVENTORY_BILLING_TYPE_LABELS[s.billingType]}
                          {s.charge && (
                            <div className="mt-1">
                              <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', chargeStatusClasses(s.charge.status))}>
                                {s.charge.invoiceNo ? `${s.charge.invoiceNo}` : 'No invoice yet'}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', saleStatusClasses(s.status))}>
                            {INVENTORY_SALE_STATUS_LABELS[s.status]}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-medium">{formatMoney(s.totalMinor, currency)}</td>
                        <td className="print-hidden-col px-4 py-3">
                          <div className="flex justify-end gap-1">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/inventory/sales/${s.id}`}>View</Link>
                            </Button>
                            {canManage && s.status === 'COMPLETED' && (
                              <Button variant="ghost" size="sm" onClick={() => void handleVoid(s)}>
                                <Ban className="size-4" /> Void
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
                  Page {page} of {totalPages} · {total} sale{total === 1 ? '' : 's'}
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
