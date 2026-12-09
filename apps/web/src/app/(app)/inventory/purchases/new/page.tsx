'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Plus, Trash2 } from 'lucide-react';
import {
  formatMoney,
  type PublicInventoryItem,
  type PublicVendor,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

interface LineRow {
  variantId: string;
  quantity: string;
  unitCost: string;
}

const emptyLine = (): LineRow => ({ variantId: '', quantity: '1', unitCost: '' });

export default function NewPurchasePage() {
  const router = useRouter();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [vendors, setVendors] = useState<PublicVendor[]>([]);
  const [items, setItems] = useState<PublicInventoryItem[]>([]);
  const [vendorId, setVendorId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayStr());
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<LineRow[]>([emptyLine()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const variants = items.flatMap((item) =>
    item.variants.map((v) => ({ ...v, itemName: item.name })),
  );

  useEffect(() => {
    api.listVendors().then(setVendors).catch(() => undefined);
    api
      .listInventoryItems({ pageSize: 100 })
      .then((r) => setItems(r.data))
      .catch(() => undefined);
  }, []);

  function setLine(index: number, patch: Partial<LineRow>) {
    setLines((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  const totalMinor = lines.reduce((sum, l) => {
    const qty = parseInt(l.quantity, 10);
    const cost = Math.round(parseFloat(l.unitCost) * 100);
    if (!Number.isInteger(qty) || !Number.isFinite(cost)) return sum;
    return sum + qty * cost;
  }, 0);

  async function handleSubmit() {
    if (!vendorId) {
      setError('Choose a vendor.');
      return;
    }
    if (!purchaseDate) {
      setError('Choose the purchase date.');
      return;
    }
    if (lines.some((l) => !l.variantId)) {
      setError('Choose a variant for every line.');
      return;
    }
    const ids = lines.map((l) => l.variantId);
    if (new Set(ids).size !== ids.length) {
      setError('Each variant may appear only once per purchase.');
      return;
    }
    const parsed = lines.map((l) => ({
      variantId: l.variantId,
      quantity: parseInt(l.quantity, 10),
      unitCostMinor: Math.round(parseFloat(l.unitCost) * 100),
    }));
    if (parsed.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) {
      setError('Quantities must be at least 1.');
      return;
    }
    if (parsed.some((l) => !Number.isFinite(l.unitCostMinor) || l.unitCostMinor < 0)) {
      setError('Enter a valid unit cost for every line.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const created = await api.createPurchase({
        vendorId,
        purchaseDate,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        lines: parsed,
      });
      router.push(`/inventory/purchases/${created.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create the purchase.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/inventory/purchases" className="text-sm text-accent hover:underline">
          ← Purchases
        </Link>
        <h2 className="text-2xl font-semibold tracking-tight">Record a purchase</h2>
        <p className="text-muted-foreground">
          A purchase starts as pending — stock increases only when it is received.
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Purchase details</CardTitle>
          <CardDescription>Costs are in {currency}.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="purchase-vendor">Vendor</Label>
              <select
                id="purchase-vendor"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
              >
                <option value="">Choose a vendor</option>
                {vendors
                  .filter((v) => v.isActive)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
              </select>
              <p className="text-xs text-muted-foreground">
                Vendors are managed under Expenses → Vendors.
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="purchase-date">Purchase date</Label>
              <Input
                id="purchase-date"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="purchase-reference">Reference (optional)</Label>
              <Input
                id="purchase-reference"
                placeholder="Supplier invoice no."
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="purchase-notes">Notes (optional)</Label>
              <Input
                id="purchase-notes"
                placeholder="Delivery note"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Lines</CardTitle>
          <CardDescription>
            Unit cost is what the school paid — it becomes the variant&apos;s last purchase cost
            for valuation when the purchase is received.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {lines.map((l, i) => (
            <div key={i} className="grid gap-3 rounded-md border p-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
              <div className="space-y-1">
                <Label htmlFor={`line-variant-${i}`}>Variant</Label>
                <select
                  id={`line-variant-${i}`}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={l.variantId}
                  onChange={(e) => setLine(i, { variantId: e.target.value })}
                >
                  <option value="">Choose a variant</option>
                  {variants.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.itemName} ({v.name}) — {v.sku} · {v.stock} on hand
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`line-qty-${i}`}>Quantity</Label>
                <Input
                  id={`line-qty-${i}`}
                  type="number"
                  min="1"
                  step="1"
                  value={l.quantity}
                  onChange={(e) => setLine(i, { quantity: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`line-cost-${i}`}>Unit cost ({currency})</Label>
                <Input
                  id={`line-cost-${i}`}
                  type="number"
                  min="0"
                  step="0.01"
                  value={l.unitCost}
                  onChange={(e) => setLine(i, { unitCost: e.target.value })}
                />
              </div>
              <div className="flex items-end">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remove line"
                  disabled={lines.length <= 1}
                  onClick={() => setLines((rows) => rows.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button variant="outline" onClick={() => setLines((rows) => [...rows, emptyLine()])}>
              <Plus className="size-4" /> Add line
            </Button>
            <p className="text-sm font-medium">Total: {formatMoney(totalMinor, currency)}</p>
          </div>
        </CardContent>
      </Card>

      <Button disabled={saving} onClick={() => void handleSubmit()}>
        {saving && <Loader2 className="size-4 animate-spin" />}
        Create purchase
      </Button>
    </div>
  );
}
