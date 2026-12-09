'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import {
  formatMoney,
  type InventorySalesReport,
  type InventoryValuationReport,
  type PublicClass,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useSchoolName, useSettings } from '@/lib/settings-context';

type Notice = { kind: 'success' | 'error'; message: string } | null;

/** Proportional bar for a totals table (no chart library — clean CSS bars). */
function ShareBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-24 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-muted-foreground">{pct}%</span>
    </div>
  );
}

function monthStart(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function InventoryReportsPage() {
  const { settings } = useSettings();
  const schoolName = useSchoolName();
  const currency = settings?.currency ?? 'USD';

  const [valuation, setValuation] = useState<InventoryValuationReport | null>(null);
  const [sales, setSales] = useState<InventorySalesReport | null>(null);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayStr());
  const [classId, setClassId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [v, s] = await Promise.all([
        api.getInventoryValuation(),
        api.getInventorySalesReport({
          from: from || undefined,
          to: to || undefined,
          classId: classId || undefined,
        }),
      ]);
      setValuation(v);
      setSales(s);
      setNotice(null);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the reports.',
      });
    } finally {
      setLoading(false);
    }
  }, [from, to, classId]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleExport(format: 'xlsx' | 'csv') {
    setExporting(true);
    try {
      ApiClient.saveFile(
        await api.downloadInventorySalesReport({
          from: from || undefined,
          to: to || undefined,
          classId: classId || undefined,
          format,
        }),
      );
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not export the sales report.',
      });
    } finally {
      setExporting(false);
    }
  }

  const maxItemTotal = Math.max(0, ...(sales?.byItem.map((r) => r.totalMinor) ?? [0]));
  const maxClassTotal = Math.max(0, ...(sales?.byClass.map((r) => r.totalMinor) ?? [0]));
  const maxValue = Math.max(0, ...(valuation?.byItem.map((r) => r.valueMinor) ?? [0]));

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/inventory" className="text-sm text-accent hover:underline">
            ← Inventory
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">Inventory reports</h2>
          <p className="text-muted-foreground">
            {schoolName} — stock valuation and sales for the selected period.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={exporting} onClick={() => void handleExport('xlsx')}>
            {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            Excel
          </Button>
          <Button variant="outline" disabled={exporting} onClick={() => void handleExport('csv')}>
            CSV
          </Button>
          <PrintButton label="Print report" />
        </div>
      </div>

      {notice && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card className="no-print">
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="space-y-1">
            <Label htmlFor="report-from">From</Label>
            <Input id="report-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-to">To</Label>
            <Input id="report-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-class">Class</Label>
            <select
              id="report-class"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <p className="text-xs text-muted-foreground">
            Valuation is as of now; the sales report covers the dates above. Voided sales are
            excluded.
          </p>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center justify-center py-16" role="status">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading reports" />
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Stock value (last purchase cost)</CardDescription>
                <CardTitle className="text-2xl">{formatMoney(valuation?.totalMinor ?? 0, currency)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">{valuation?.totalUnits ?? 0} units on hand</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Sales in period</CardDescription>
                <CardTitle className="text-2xl">{formatMoney(sales?.totalMinor ?? 0, currency)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  {sales?.saleCount ?? 0} sale{(sales?.saleCount ?? 0) === 1 ? '' : 's'} · {sales?.totalUnits ?? 0} units
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Direct vs invoiced</CardDescription>
                <CardTitle className="text-2xl">{formatMoney(sales?.directMinor ?? 0, currency)}</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground">
                  Direct {formatMoney(sales?.directMinor ?? 0, currency)} · invoiced{' '}
                  {formatMoney(sales?.invoicedMinor ?? 0, currency)}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Valuation by item</CardTitle>
              <CardDescription>Stock on hand × last purchase cost.</CardDescription>
            </CardHeader>
            <CardContent>
              {(valuation?.byItem.length ?? 0) === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">No stock on hand.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50 text-left">
                        <th className="px-4 py-3 font-medium">Item</th>
                        <th className="px-4 py-3 font-medium">Variants</th>
                        <th className="px-4 py-3 font-medium text-right">Units</th>
                        <th className="px-4 py-3 font-medium">Share</th>
                        <th className="px-4 py-3 font-medium text-right">Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {valuation?.byItem.map((row) => (
                        <tr key={row.itemId} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{row.itemName}</td>
                          <td className="px-4 py-3">
                            {row.variants.map((v) => `${v.variantName} (${v.variantSku}) × ${v.stock}`).join(', ')}
                          </td>
                          <td className="px-4 py-3 text-right">{row.units}</td>
                          <td className="px-4 py-3">
                            <ShareBar value={row.valueMinor} max={maxValue} />
                          </td>
                          <td className="px-4 py-3 text-right font-medium">{formatMoney(row.valueMinor, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Sales by item</CardTitle>
              <CardDescription>
                {sales?.from} to {sales?.to}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {(sales?.byItem.length ?? 0) === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">No sales in this period.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50 text-left">
                        <th className="px-4 py-3 font-medium">Item</th>
                        <th className="px-4 py-3 font-medium text-right">Units</th>
                        <th className="px-4 py-3 font-medium">Share</th>
                        <th className="px-4 py-3 font-medium text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sales?.byItem.map((row) => (
                        <tr key={row.itemId} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{row.itemName}</td>
                          <td className="px-4 py-3 text-right">{row.units}</td>
                          <td className="px-4 py-3">
                            <ShareBar value={row.totalMinor} max={maxItemTotal} />
                          </td>
                          <td className="px-4 py-3 text-right font-medium">{formatMoney(row.totalMinor, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Sales by class</CardTitle>
                <CardDescription>Completed sales only.</CardDescription>
              </CardHeader>
              <CardContent>
                {(sales?.byClass.length ?? 0) === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">No sales in this period.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50 text-left">
                          <th className="px-4 py-3 font-medium">Class</th>
                          <th className="px-4 py-3 font-medium text-right">Units</th>
                          <th className="px-4 py-3 font-medium">Share</th>
                          <th className="px-4 py-3 font-medium text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sales?.byClass.map((row) => (
                          <tr key={row.classId} className="border-b last:border-0">
                            <td className="px-4 py-3 font-medium">{row.className}</td>
                            <td className="px-4 py-3 text-right">{row.units}</td>
                            <td className="px-4 py-3">
                              <ShareBar value={row.totalMinor} max={maxClassTotal} />
                            </td>
                            <td className="px-4 py-3 text-right font-medium">{formatMoney(row.totalMinor, currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Sales by month</CardTitle>
                <CardDescription>Completed sales only.</CardDescription>
              </CardHeader>
              <CardContent>
                {(sales?.byMonth.length ?? 0) === 0 ? (
                  <p className="py-4 text-center text-sm text-muted-foreground">No sales in this period.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50 text-left">
                          <th className="px-4 py-3 font-medium">Month</th>
                          <th className="px-4 py-3 font-medium text-right">Units</th>
                          <th className="px-4 py-3 font-medium text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sales?.byMonth.map((row) => (
                          <tr key={row.month} className="border-b last:border-0">
                            <td className="px-4 py-3 font-medium">{row.month}</td>
                            <td className="px-4 py-3 text-right">{row.units}</td>
                            <td className="px-4 py-3 text-right font-medium">{formatMoney(row.totalMinor, currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
