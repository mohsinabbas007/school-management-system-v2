'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  INVENTORY_ITEM_TYPE_LABELS,
  formatMoney,
  type LowStockRow,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { itemTypeClasses } from '@/lib/inventory';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

export default function LowStockPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [rows, setRows] = useState<LowStockRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .listLowStock()
      .then(setRows)
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Could not load low stock.'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/inventory" className="text-sm text-accent hover:underline">
            ← Inventory
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">Low stock alerts</h2>
          <p className="text-muted-foreground">
            Variants at or below their low-stock threshold. The dashboard (Module 11) consumes
            this same list.
          </p>
        </div>
        {canManage && (
          <Button asChild>
            <Link href="/inventory/purchases/new">Order more</Link>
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
        <CardHeader>
          <CardTitle>{rows.length} variant{rows.length === 1 ? '' : 's'} low on stock</CardTitle>
          <CardDescription>
            Reorder before these run out — issuing more than the stock on hand is rejected.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading low stock" />
            </div>
          ) : rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Nothing is low on stock. All variants are above their thresholds.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Item</th>
                    <th className="px-4 py-3 font-medium">Variant</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium text-right">Stock</th>
                    <th className="px-4 py-3 font-medium text-right">Threshold</th>
                    <th className="px-4 py-3 font-medium text-right">Selling price</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.variantId} className="border-b last:border-0">
                      <td className="px-4 py-3">
                        <Link href={`/inventory/${r.itemId}`} className="font-medium text-accent hover:underline">
                          {r.itemName}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        {r.variantName} ({r.variantSku})
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', itemTypeClasses(r.itemType))}>
                          {INVENTORY_ITEM_TYPE_LABELS[r.itemType]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-medium text-destructive">{r.stock}</td>
                      <td className="px-4 py-3 text-right">{r.lowStockThreshold}</td>
                      <td className="px-4 py-3 text-right">{formatMoney(r.unitPriceMinor, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
