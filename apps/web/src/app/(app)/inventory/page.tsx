'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Download, Loader2, Pencil, Plus, UserCheck, UserX } from 'lucide-react';
import {
  INVENTORY_ITEM_TYPES,
  INVENTORY_ITEM_TYPE_LABELS,
  formatMoney,
  type InventoryItemType,
  type Paginated,
  type PublicInventoryItem,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { itemTypeClasses, lowStockClasses } from '@/lib/inventory';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const PAGE_SIZE = 20;

export default function InventoryPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const { confirm, dialog } = useConfirm();

  /** Phase 4 — row actions: deactivation is the delete-equivalent for items (stock history is kept). */
  async function handleToggleActive(item: PublicInventoryItem) {
    const reactivating = !item.isActive;
    const ok = await confirm({
      title: reactivating ? `Reactivate ${item.name}?` : `Deactivate ${item.name}?`,
      description: reactivating
        ? 'The item returns to the catalogue.'
        : 'The item leaves the catalogue. Its stock movements and sale history are kept.',
      confirmLabel: reactivating ? 'Reactivate' : 'Deactivate',
      variant: reactivating ? 'default' : 'destructive',
    });
    if (!ok) return;
    setNotice(null);
    try {
      await api.updateInventoryItem(item.id, { isActive: reactivating });
      setNotice({ kind: 'success', message: reactivating ? `${item.name} has been reactivated.` : `${item.name} has been deactivated.` });
      void load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update the item.',
      });
    }
  }

  const [items, setItems] = useState<PublicInventoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const [searchFilter, setSearchFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<InventoryItemType | ''>('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const lowStockCount = items.filter((i) => i.isLowStock).length;
  const totalUnits = items.reduce((sum, i) => sum + i.totalStock, 0);
  const totalValuation = items.reduce((sum, i) => sum + i.valuationMinor, 0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result: Paginated<PublicInventoryItem> = await api.listInventoryItems({
        search: searchFilter || undefined,
        type: typeFilter || undefined,
        category: categoryFilter || undefined,
        lowStockOnly: lowStockOnly || undefined,
        page,
        pageSize: PAGE_SIZE,
      });
      setItems(result.data);
      setTotal(result.meta.total);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load inventory.',
      });
    } finally {
      setLoading(false);
    }
  }, [searchFilter, typeFilter, categoryFilter, lowStockOnly, page]);

  useEffect(() => {
    api
      .listInventoryItems({ pageSize: 100 })
      .then((r) => {
        const cats = [...new Set(r.data.map((i) => i.category).filter((c): c is string => Boolean(c)))];
        setCategories(cats.sort());
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetFilters() {
    setSearchFilter('');
    setTypeFilter('');
    setCategoryFilter('');
    setLowStockOnly(false);
    setPage(1);
  }

  async function handleExport(format: 'xlsx' | 'csv') {
    setExporting(true);
    try {
      ApiClient.saveFile(
        await api.downloadInventoryItems({
          search: searchFilter || undefined,
          type: typeFilter || undefined,
          category: categoryFilter || undefined,
          lowStockOnly: lowStockOnly || undefined,
          format,
        }),
      );
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not export inventory.',
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        description="Books and uniforms — stock is derived from every movement, never a stored counter."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/inventory/purchases">Purchases</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/inventory/sales">Sales &amp; issues</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/inventory/low-stock">Low stock</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/inventory/reports">Reports</Link>
          </Button>
          <Button variant="outline" disabled={exporting} onClick={() => void handleExport('xlsx')}>
            {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            Excel
          </Button>
          <Button variant="outline" disabled={exporting} onClick={() => void handleExport('csv')}>
            CSV
          </Button>
          {canManage && (
            <Button asChild>
              <Link href="/inventory/new">
                <Plus className="size-4" /> New item
              </Link>
            </Button>
          )}
          </>
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Items in the filtered set</CardDescription>
            <CardTitle className="text-2xl">{total}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{totalUnits} units on hand (this page)</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Stock value (last purchase cost)</CardDescription>
            <CardTitle className="text-2xl">{formatMoney(totalValuation, currency)}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Valuation of the items on this page</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Low stock on this page</CardDescription>
            <CardTitle className="text-2xl">{lowStockCount}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              <Link href="/inventory/low-stock" className="text-accent hover:underline">
                See all low-stock variants
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="space-y-1">
            <Label htmlFor="filter-search">Search</Label>
            <Input
              id="filter-search"
              placeholder="Name or SKU"
              value={searchFilter}
              onChange={(e) => {
                setSearchFilter(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="filter-type">Type</Label>
            <select
              id="filter-type"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as InventoryItemType | '');
                setPage(1);
              }}
            >
              <option value="">All types</option>
              {INVENTORY_ITEM_TYPES.map((t) => (
                <option key={t} value={t}>
                  {INVENTORY_ITEM_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="filter-category">Category</Label>
            <select
              id="filter-category"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <label className="flex h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={lowStockOnly}
              onChange={(e) => {
                setLowStockOnly(e.target.checked);
                setPage(1);
              }}
            />
            Low stock only
          </label>
          <Button variant="ghost" onClick={resetFilters}>
            Clear filters
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading inventory" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No items match these filters.{' '}
              {canManage && (
                <Link href="/inventory/new" className="text-accent hover:underline">
                  Add the first one.
                </Link>
              )}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left">
                      <th className="px-4 py-3 font-medium">Item</th>
                      <th className="px-4 py-3 font-medium">Type</th>
                      <th className="px-4 py-3 font-medium">Category</th>
                      <th className="px-4 py-3 font-medium">Variants</th>
                      <th className="px-4 py-3 font-medium text-right">Stock</th>
                      <th className="px-4 py-3 font-medium text-right">Value</th>
                      <th className="px-4 py-3 text-right font-medium print-hidden-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={item.id} className="border-b last:border-0">
                        <td className="px-4 py-3">
                          <Link href={`/inventory/${item.id}`} className="font-medium text-accent hover:underline">
                            {item.name}
                          </Link>
                          {!item.isActive && (
                            <span className="ml-2 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                              Inactive
                            </span>
                          )}
                          {item.isLowStock && (
                            <span className={cn('ml-2 rounded-full px-2 py-0.5 text-xs font-medium', lowStockClasses())}>
                              Low stock
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', itemTypeClasses(item.type))}>
                            {INVENTORY_ITEM_TYPE_LABELS[item.type]}
                          </span>
                        </td>
                        <td className="px-4 py-3">{item.category ?? '—'}</td>
                        <td className="px-4 py-3">
                          {item.variants.map((v) => `${v.name} (${v.sku})`).join(', ')}
                        </td>
                        <td className="px-4 py-3 text-right font-medium">{item.totalStock}</td>
                        <td className="px-4 py-3 text-right font-medium">{formatMoney(item.valuationMinor, currency)}</td>
                        <td className="print-hidden-col px-4 py-3">
                          <div className="flex justify-end gap-1">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/inventory/${item.id}`}>View</Link>
                            </Button>
                            {canManage && (
                              <>
                                <Button asChild variant="ghost" size="sm">
                                  <Link href={`/inventory/${item.id}?edit=1`}>
                                    <Pencil className="size-4" /> Edit
                                  </Link>
                                </Button>
                                {item.isActive ? (
                                  <Button variant="ghost" size="sm" onClick={() => void handleToggleActive(item)}>
                                    <UserX className="size-4" /> Deactivate
                                  </Button>
                                ) : (
                                  <Button variant="ghost" size="sm" onClick={() => void handleToggleActive(item)}>
                                    <UserCheck className="size-4" /> Reactivate
                                  </Button>
                                )}
                              </>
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
                  Page {page} of {totalPages} · {total} item{total === 1 ? '' : 's'}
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
      {dialog}
    </div>
  );
}
