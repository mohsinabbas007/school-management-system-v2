'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Plus, Trash2 } from 'lucide-react';
import {
  INVENTORY_ITEM_TYPES,
  INVENTORY_ITEM_TYPE_LABELS,
  type InventoryItemType,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';

interface VariantRow {
  name: string;
  sku: string;
  unitPrice: string;
  lowStockThreshold: string;
}

const emptyVariant = (): VariantRow => ({ name: '', sku: '', unitPrice: '', lowStockThreshold: '0' });

export default function NewInventoryItemPage() {
  const router = useRouter();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [name, setName] = useState('');
  const [type, setType] = useState<InventoryItemType>('BOOK');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [variants, setVariants] = useState<VariantRow[]>([emptyVariant()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function setVariant(index: number, patch: Partial<VariantRow>) {
    setVariants((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  async function handleSubmit() {
    if (!name.trim()) {
      setError('Enter the item name.');
      return;
    }
    const skus = variants.map((v) => v.sku.trim());
    if (skus.some((s) => !s)) {
      setError('Every variant needs a SKU.');
      return;
    }
    if (new Set(skus).size !== skus.length) {
      setError('Variant SKUs must be unique.');
      return;
    }
    const parsed = variants.map((v) => ({
      name: v.name.trim() || 'Standard',
      sku: v.sku.trim(),
      unitPriceMinor: Math.round(parseFloat(v.unitPrice) * 100),
      lowStockThreshold: parseInt(v.lowStockThreshold, 10) || 0,
    }));
    if (parsed.some((v) => !Number.isFinite(v.unitPriceMinor) || v.unitPriceMinor < 0)) {
      setError('Enter a valid selling price for every variant.');
      return;
    }
    if (parsed.some((v) => v.lowStockThreshold < 0)) {
      setError('Low-stock thresholds cannot be negative.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const created = await api.createInventoryItem({
        name: name.trim(),
        type,
        category: category.trim() || undefined,
        description: description.trim() || undefined,
        variants: parsed,
      });
      router.push(`/inventory/${created.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create the item.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/inventory" className="text-sm text-accent hover:underline">
          ← Inventory
        </Link>
        <h2 className="text-2xl font-semibold tracking-tight">Add an inventory item</h2>
        <p className="text-muted-foreground">
          Books get one &ldquo;Standard&rdquo; variant; uniforms get one variant per size. Stock
          starts at zero — receive a purchase to stock it.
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
          <CardTitle>Item details</CardTitle>
          <CardDescription>Prices are in {currency}.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="item-name">Name</Label>
            <Input
              id="item-name"
              placeholder="e.g. School Shirt — White"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="item-type">Type</Label>
              <select
                id="item-type"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={type}
                onChange={(e) => setType(e.target.value as InventoryItemType)}
              >
                {INVENTORY_ITEM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {INVENTORY_ITEM_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="item-category">Category</Label>
              <Input
                id="item-category"
                placeholder="e.g. Uniforms, Textbooks"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="item-description">Description</Label>
            <Input
              id="item-description"
              placeholder="Optional note about the item"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Variants</CardTitle>
          <CardDescription>
            Each variant has its own SKU, selling price and low-stock threshold, and holds its own
            stock.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {variants.map((v, i) => (
            <div key={i} className="grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
              <div className="space-y-1">
                <Label htmlFor={`variant-name-${i}`}>Variant name</Label>
                <Input
                  id={`variant-name-${i}`}
                  placeholder="S, M, Standard…"
                  value={v.name}
                  onChange={(e) => setVariant(i, { name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`variant-sku-${i}`}>SKU</Label>
                <Input
                  id={`variant-sku-${i}`}
                  placeholder="UN-SHIRT-S"
                  value={v.sku}
                  onChange={(e) => setVariant(i, { sku: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`variant-price-${i}`}>Selling price ({currency})</Label>
                <Input
                  id={`variant-price-${i}`}
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={v.unitPrice}
                  onChange={(e) => setVariant(i, { unitPrice: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`variant-threshold-${i}`}>Low-stock at</Label>
                <Input
                  id={`variant-threshold-${i}`}
                  type="number"
                  min="0"
                  step="1"
                  value={v.lowStockThreshold}
                  onChange={(e) => setVariant(i, { lowStockThreshold: e.target.value })}
                />
              </div>
              <div className="flex items-end">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Remove variant"
                  disabled={variants.length <= 1}
                  onClick={() => setVariants((rows) => rows.filter((_, j) => j !== i))}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            </div>
          ))}
          <Button variant="outline" onClick={() => setVariants((rows) => [...rows, emptyVariant()])}>
            <Plus className="size-4" /> Add variant
          </Button>
        </CardContent>
      </Card>

      <Button disabled={saving} onClick={() => void handleSubmit()}>
        {saving && <Loader2 className="size-4 animate-spin" />}
        Create item
      </Button>
    </div>
  );
}
