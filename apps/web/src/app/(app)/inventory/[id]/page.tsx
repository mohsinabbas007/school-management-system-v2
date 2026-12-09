'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Plus } from 'lucide-react';
import {
  INVENTORY_ITEM_TYPES,
  INVENTORY_ITEM_TYPE_LABELS,
  STOCK_MOVEMENT_TYPE_LABELS,
  formatMoney,
  type InventoryItemType,
  type Paginated,
  type PublicInventoryItem,
  type PublicStockMovement,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { itemTypeClasses, lowStockClasses, movementTypeClasses } from '@/lib/inventory';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const PAGE_SIZE = 20;

export default function InventoryItemPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [item, setItem] = useState<PublicInventoryItem | null>(null);
  const [movements, setMovements] = useState<PublicStockMovement[]>([]);
  const [movementTotal, setMovementTotal] = useState(0);
  const [movementPage, setMovementPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  // Add-variant form
  const [newVariantName, setNewVariantName] = useState('');
  const [newVariantSku, setNewVariantSku] = useState('');
  const [newVariantPrice, setNewVariantPrice] = useState('');
  const [newVariantThreshold, setNewVariantThreshold] = useState('0');
  const [savingVariant, setSavingVariant] = useState(false);

  // Per-variant price/threshold edits (variant id -> values)
  const [edits, setEdits] = useState<Record<string, { price: string; threshold: string }>>({});
  const [savingEdit, setSavingEdit] = useState<string | null>(null);

  // Adjust-stock form
  const [adjustVariantId, setAdjustVariantId] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  const movementPages = Math.max(1, Math.ceil(movementTotal / PAGE_SIZE));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.getInventoryItem(id);
      setItem(result);
      const firstVariant = result.variants[0];
      if (!adjustVariantId && firstVariant) setAdjustVariantId(firstVariant.id);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the item.',
      });
    } finally {
      setLoading(false);
    }
  }, [id, adjustVariantId]);

  const loadMovements = useCallback(async () => {
    try {
      const result: Paginated<PublicStockMovement> = await api.listStockMovements({
        itemId: id,
        page: movementPage,
        pageSize: PAGE_SIZE,
      });
      setMovements(result.data);
      setMovementTotal(result.meta.total);
    } catch {
      // Movements are secondary; the item itself already loaded.
    }
  }, [id, movementPage]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadMovements();
  }, [loadMovements]);

  function editFor(variantId: string, priceMinor: number, threshold: number) {
    return (
      edits[variantId] ?? {
        price: (priceMinor / 100).toFixed(2),
        threshold: String(threshold),
      }
    );
  }

  async function handleSaveVariant(variantId: string, currentPrice: number, currentThreshold: number) {
    const edit = editFor(variantId, currentPrice, currentThreshold);
    const unitPriceMinor = Math.round(parseFloat(edit.price) * 100);
    const lowStockThreshold = parseInt(edit.threshold, 10);
    if (!Number.isFinite(unitPriceMinor) || unitPriceMinor < 0) {
      setNotice({ kind: 'error', message: 'Enter a valid selling price.' });
      return;
    }
    if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0) {
      setNotice({ kind: 'error', message: 'Enter a valid low-stock threshold.' });
      return;
    }
    setSavingEdit(variantId);
    try {
      const updated = await api.updateInventoryVariant(variantId, { unitPriceMinor, lowStockThreshold });
      setItem(updated);
      setNotice({ kind: 'success', message: 'Variant updated. Price changes do not rewrite past sales.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update the variant.',
      });
    } finally {
      setSavingEdit(null);
    }
  }

  async function handleAddVariant() {
    if (!newVariantSku.trim()) {
      setNotice({ kind: 'error', message: 'Enter a SKU for the new variant.' });
      return;
    }
    const unitPriceMinor = Math.round(parseFloat(newVariantPrice) * 100);
    const lowStockThreshold = parseInt(newVariantThreshold, 10) || 0;
    if (!Number.isFinite(unitPriceMinor) || unitPriceMinor < 0) {
      setNotice({ kind: 'error', message: 'Enter a valid selling price.' });
      return;
    }
    setSavingVariant(true);
    try {
      const updated = await api.createInventoryVariant(id, {
        name: newVariantName.trim() || 'Standard',
        sku: newVariantSku.trim(),
        unitPriceMinor,
        lowStockThreshold,
      });
      setItem(updated);
      setNewVariantName('');
      setNewVariantSku('');
      setNewVariantPrice('');
      setNewVariantThreshold('0');
      setNotice({ kind: 'success', message: 'Variant added.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not add the variant.',
      });
    } finally {
      setSavingVariant(false);
    }
  }

  async function handleAdjust() {
    const quantityDelta = parseInt(adjustDelta, 10);
    if (!adjustVariantId) {
      setNotice({ kind: 'error', message: 'Choose a variant.' });
      return;
    }
    if (!Number.isInteger(quantityDelta) || quantityDelta === 0) {
      setNotice({ kind: 'error', message: 'Enter a non-zero quantity change (e.g. 2 or -1).' });
      return;
    }
    if (!adjustReason.trim()) {
      setNotice({ kind: 'error', message: 'Give a reason for the adjustment — it is audited.' });
      return;
    }
    setAdjusting(true);
    try {
      await api.adjustStock({ variantId: adjustVariantId, quantityDelta, reason: adjustReason.trim() });
      setAdjustDelta('');
      setAdjustReason('');
      setNotice({ kind: 'success', message: 'Stock adjusted.' });
      await load();
      await loadMovements();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not adjust stock.',
      });
    } finally {
      setAdjusting(false);
    }
  }

  async function handleToggleActive() {
    if (!item) return;
    try {
      const updated = await api.updateInventoryItem(item.id, { isActive: !item.isActive });
      setItem(updated);
      setNotice({ kind: 'success', message: updated.isActive ? 'Item reactivated.' : 'Item deactivated.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update the item.',
      });
    }
  }

  // Phase 4 — item edit (name/type/category/description). The page only
  // edited variant prices before; the item itself could not be changed.
  const [showEdit, setShowEdit] = useState(false);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<InventoryItemType>('OTHER');
  const [editCategory, setEditCategory] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [savingItemEdit, setSavingItemEdit] = useState(false);

  function openEdit() {
    if (!item) return;
    setEditName(item.name);
    setEditType(item.type);
    setEditCategory(item.category ?? '');
    setEditDescription(item.description ?? '');
    setShowEdit(true);
  }

  // The Inventory list links here with ?edit=1 to open the edit form.
  useEffect(() => {
    if (item && new URLSearchParams(window.location.search).get('edit') === '1' && !showEdit) {
      openEdit();
    }
    // Only the first load opens the form.
  }, [item]);

  async function handleSaveEdit() {
    if (!item) return;
    setSavingItemEdit(true);
    setNotice(null);
    try {
      const updated = await api.updateInventoryItem(item.id, {
        name: editName.trim(),
        type: editType,
        category: editCategory.trim() || null,
        description: editDescription.trim() || null,
      });
      setItem(updated);
      setShowEdit(false);
      setNotice({ kind: 'success', message: 'Item updated.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update the item.',
      });
    } finally {
      setSavingItemEdit(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading item" />
      </div>
    );
  }

  if (!item) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>Item not found.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/inventory" className="text-sm text-accent hover:underline">
            ← Inventory
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">{item.name}</h2>
          <p className="text-muted-foreground">
            {item.category ?? 'No category'}
            {item.description ? ` · ${item.description}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <>
              <Button variant="outline" onClick={() => (showEdit ? setShowEdit(false) : openEdit())}>
                <Pencil className="size-4" /> {showEdit ? 'Cancel edit' : 'Edit item'}
              </Button>
              <Button variant="outline" onClick={() => void handleToggleActive()}>
                {item.isActive ? 'Deactivate' : 'Reactivate'}
              </Button>
            </>
          )}
        </div>
      </div>

      {showEdit && (
        <Card>
          <CardHeader>
            <CardTitle>Edit item</CardTitle>
            <CardDescription>Name, type, category and description. Stock is derived from movements and is not edited here.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="edit-item-name">Name</Label>
                <Input id="edit-item-name" value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-item-type">Type</Label>
                <select
                  id="edit-item-type"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={editType}
                  onChange={(e) => setEditType(e.target.value as InventoryItemType)}
                >
                  {INVENTORY_ITEM_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {INVENTORY_ITEM_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="edit-item-category">Category</Label>
                <Input id="edit-item-category" value={editCategory} onChange={(e) => setEditCategory(e.target.value)} placeholder="e.g. Uniforms" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="edit-item-description">Description</Label>
                <Input id="edit-item-description" value={editDescription} onChange={(e) => setEditDescription(e.target.value)} />
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={savingItemEdit || !editName.trim()} onClick={() => void handleSaveEdit()}>
                {savingItemEdit && <Loader2 className="size-4 animate-spin" />} Save changes
              </Button>
              <Button size="sm" variant="outline" onClick={() => setShowEdit(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Type</CardDescription>
            <CardTitle className="text-2xl">
              <span className={cn('rounded-full px-2 py-0.5 text-sm font-medium', itemTypeClasses(item.type))}>
                {INVENTORY_ITEM_TYPE_LABELS[item.type]}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{item.variants.length} variant{item.variants.length === 1 ? '' : 's'}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Stock on hand (derived)</CardDescription>
            <CardTitle className="text-2xl">{item.totalStock} units</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {item.isLowStock ? 'At or below the low-stock threshold.' : 'Above the low-stock threshold.'}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Value (last purchase cost)</CardDescription>
            <CardTitle className="text-2xl">{formatMoney(item.valuationMinor, currency)}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Stock × last purchase cost per variant</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Variants</CardTitle>
          <CardDescription>
            Selling prices are snapshotted on each sale — changing a price never rewrites history.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-4 py-3 font-medium">Variant</th>
                  <th className="px-4 py-3 font-medium">SKU</th>
                  <th className="px-4 py-3 font-medium text-right">Stock</th>
                  <th className="px-4 py-3 font-medium">Selling price</th>
                  <th className="px-4 py-3 font-medium">Low-stock at</th>
                  {canManage && <th className="px-4 py-3 font-medium"> </th>}
                </tr>
              </thead>
              <tbody>
                {item.variants.map((v) => {
                  const edit = editFor(v.id, v.unitPriceMinor, v.lowStockThreshold);
                  return (
                    <tr key={v.id} className="border-b last:border-0">
                      <td className="px-4 py-3 font-medium">
                        {v.name}
                        {v.isLowStock && (
                          <span className={cn('ml-2 rounded-full px-2 py-0.5 text-xs font-medium', lowStockClasses())}>
                            Low stock
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">{v.sku}</td>
                      <td className="px-4 py-3 text-right font-medium">{v.stock}</td>
                      <td className="px-4 py-3">
                        {canManage ? (
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            className="h-8 w-28"
                            aria-label={`Selling price for ${v.name}`}
                            value={edit.price}
                            onChange={(e) =>
                              setEdits((prev) => ({ ...prev, [v.id]: { ...edit, price: e.target.value } }))
                            }
                          />
                        ) : (
                          formatMoney(v.unitPriceMinor, currency)
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {canManage ? (
                          <Input
                            type="number"
                            min="0"
                            step="1"
                            className="h-8 w-20"
                            aria-label={`Low-stock threshold for ${v.name}`}
                            value={edit.threshold}
                            onChange={(e) =>
                              setEdits((prev) => ({ ...prev, [v.id]: { ...edit, threshold: e.target.value } }))
                            }
                          />
                        ) : (
                          v.lowStockThreshold
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={savingEdit === v.id}
                            onClick={() => void handleSaveVariant(v.id, v.unitPriceMinor, v.lowStockThreshold)}
                          >
                            {savingEdit === v.id ? <Loader2 className="size-4 animate-spin" /> : 'Save'}
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {canManage && (
            <div className="mt-4 space-y-3 rounded-md border p-4">
              <h3 className="text-sm font-medium">Add a variant</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="new-variant-name">Name</Label>
                  <Input
                    id="new-variant-name"
                    placeholder="L"
                    value={newVariantName}
                    onChange={(e) => setNewVariantName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-variant-sku">SKU</Label>
                  <Input
                    id="new-variant-sku"
                    placeholder="UN-SHIRT-L"
                    value={newVariantSku}
                    onChange={(e) => setNewVariantSku(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-variant-price">Selling price ({currency})</Label>
                  <Input
                    id="new-variant-price"
                    type="number"
                    min="0"
                    step="0.01"
                    value={newVariantPrice}
                    onChange={(e) => setNewVariantPrice(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-variant-threshold">Low-stock at</Label>
                  <Input
                    id="new-variant-threshold"
                    type="number"
                    min="0"
                    step="1"
                    value={newVariantThreshold}
                    onChange={(e) => setNewVariantThreshold(e.target.value)}
                  />
                </div>
              </div>
              <Button variant="outline" disabled={savingVariant} onClick={() => void handleAddVariant()}>
                {savingVariant ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Add variant
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle>Adjust stock</CardTitle>
            <CardDescription>
              Manual correction (found stock, damage, write-off). Adjustments are movements on the
              ledger — history is never edited — and cannot take stock below zero.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="adjust-variant">Variant</Label>
              <select
                id="adjust-variant"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={adjustVariantId}
                onChange={(e) => setAdjustVariantId(e.target.value)}
              >
                {item.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.sku}) — {v.stock} on hand
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="adjust-delta">Quantity change</Label>
              <Input
                id="adjust-delta"
                type="number"
                step="1"
                placeholder="+2 or -1"
                className="w-32"
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
              />
            </div>
            <div className="min-w-64 flex-1 space-y-1">
              <Label htmlFor="adjust-reason">Reason</Label>
              <Input
                id="adjust-reason"
                placeholder="e.g. Found in store room"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
              />
            </div>
            <Button disabled={adjusting} onClick={() => void handleAdjust()}>
              {adjusting && <Loader2 className="size-4 animate-spin" />}
              Record adjustment
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Stock movements</CardTitle>
          <CardDescription>
            Every stock change, newest first. Stock on hand is the sum of these rows.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {movements.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No movements yet — receive a purchase to stock this item.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left">
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Type</th>
                      <th className="px-4 py-3 font-medium">Variant</th>
                      <th className="px-4 py-3 font-medium text-right">Qty</th>
                      <th className="px-4 py-3 font-medium">Reference</th>
                      <th className="px-4 py-3 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {movements.map((m) => (
                      <tr key={m.id} className="border-b last:border-0">
                        <td className="px-4 py-3 whitespace-nowrap">{m.createdAt.slice(0, 10)}</td>
                        <td className="px-4 py-3">
                          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', movementTypeClasses(m.type))}>
                            {STOCK_MOVEMENT_TYPE_LABELS[m.type]}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {m.variantName} ({m.variantSku})
                        </td>
                        <td className="px-4 py-3 text-right font-medium">
                          {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                        </td>
                        <td className="px-4 py-3">
                          {m.purchaseNo ? (
                            <Link href={`/inventory/purchases`} className="text-accent hover:underline">
                              {m.purchaseNo}
                            </Link>
                          ) : m.saleNo ? (
                            <Link href={`/inventory/sales`} className="text-accent hover:underline">
                              {m.saleNo}
                            </Link>
                          ) : (
                            '—'
                          )}
                          {m.studentName ? ` · ${m.studentName}` : ''}
                        </td>
                        <td className="px-4 py-3">{m.reason ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  Page {movementPage} of {movementPages} · {movementTotal} movement{movementTotal === 1 ? '' : 's'}
                </span>
                <span className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={movementPage <= 1}
                    onClick={() => setMovementPage(movementPage - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={movementPage >= movementPages}
                    onClick={() => setMovementPage(movementPage + 1)}
                  >
                    Next
                  </Button>
                </span>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
