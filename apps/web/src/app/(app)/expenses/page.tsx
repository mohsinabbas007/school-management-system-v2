'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Ban, CheckCircle2, Download, Loader2, Plus } from 'lucide-react';
import {
  EXPENSE_STATUS_LABELS,
  EXPENSE_STATUSES,
  formatMoney,
  type ExpenseStatus,
  type Paginated,
  type PublicExpense,
  type PublicExpenseCategory,
  type PublicVendor,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useReason } from '@/components/ui/reason-dialog';
import { expenseStatusClasses } from '@/lib/expenses';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const PAGE_SIZE = 20;

export default function ExpensesPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canRecord = user?.role === 'SUPER_ADMIN' || user?.role === 'ACCOUNTANT';
  const { askReason, dialog: reasonDialog } = useReason();

  /** Phase 4 — row actions: voiding needs an audited reason (see ReasonDialog). */
  async function handleVoid(e: PublicExpense) {
    const reason = await askReason({
      title: 'Void this expense?',
      description: `${e.description} · ${formatMoney(e.amountMinor, currency)} · the record and its receipt are kept for history, marked VOID.`,
      confirmLabel: 'Void expense',
    });
    if (reason === null) return;
    setNotice(null);
    try {
      await api.voidExpense(e.id, reason);
      setNotice({ kind: 'success', message: 'Expense has been voided.' });
      void load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not void the expense.',
      });
    }
  }

  const [categories, setCategories] = useState<PublicExpenseCategory[]>([]);
  const [vendors, setVendors] = useState<PublicVendor[]>([]);
  const [expenses, setExpenses] = useState<PublicExpense[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const [categoryFilter, setCategoryFilter] = useState('');
  const [vendorFilter, setVendorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<ExpenseStatus | ''>('');
  const [fromFilter, setFromFilter] = useState('');
  const [toFilter, setToFilter] = useState('');

  const [totals, setTotals] = useState({
    reportableTotalMinor: 0,
    reportableCount: 0,
    pendingTotalMinor: 0,
    pendingCount: 0,
  });

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result: Paginated<PublicExpense> & {
        totals: typeof totals;
      } = await api.listExpenses({
        categoryId: categoryFilter || undefined,
        vendorId: vendorFilter || undefined,
        status: statusFilter || undefined,
        from: fromFilter || undefined,
        to: toFilter || undefined,
        page,
        pageSize: PAGE_SIZE,
      });
      setExpenses(result.data);
      setTotal(result.meta.total);
      setTotals(result.totals);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load expenses.',
      });
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, vendorFilter, statusFilter, fromFilter, toFilter, page]);

  useEffect(() => {
    api.listExpenseCategories().then(setCategories).catch(() => undefined);
    api.listVendors().then(setVendors).catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetFilters() {
    setCategoryFilter('');
    setVendorFilter('');
    setStatusFilter('');
    setFromFilter('');
    setToFilter('');
    setPage(1);
  }

  async function handleExport(format: 'xlsx' | 'csv') {
    setExporting(true);
    try {
      ApiClient.saveFile(
        await api.downloadExpenses({
          categoryId: categoryFilter || undefined,
          vendorId: vendorFilter || undefined,
          status: statusFilter || undefined,
          from: fromFilter || undefined,
          to: toFilter || undefined,
          format,
        }),
      );
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not export expenses.',
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        description="School spending with an approval workflow — record, approve, pay."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/expenses/reports">Reports</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/expenses/categories">Categories</Link>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/expenses/vendors">Vendors</Link>
            </Button>
            <Button variant="outline" disabled={exporting} onClick={() => void handleExport('xlsx')}>
              {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
              Excel
            </Button>
            <Button variant="outline" disabled={exporting} onClick={() => void handleExport('csv')}>
              CSV
            </Button>
            {canRecord && (
              <Button asChild>
                <Link href="/expenses/new">
                  <Plus className="size-4" /> New expense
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

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Spent / committed (approved + paid)</CardDescription>
            <CardTitle className="text-2xl">{formatMoney(totals.reportableTotalMinor, currency)}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {totals.reportableCount} expense{totals.reportableCount === 1 ? '' : 's'} in the filtered set
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Pending approval</CardDescription>
            <CardTitle className="text-2xl">{formatMoney(totals.pendingTotalMinor, currency)}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              {totals.pendingCount} expense{totals.pendingCount === 1 ? '' : 's'} awaiting approval
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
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
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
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
                setStatusFilter(e.target.value as ExpenseStatus | '');
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {EXPENSE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {EXPENSE_STATUS_LABELS[s]}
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
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading expenses" />
            </div>
          ) : expenses.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No expenses match these filters.{' '}
              {canRecord && (
                <Link href="/expenses/new" className="text-accent hover:underline">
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
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Description</th>
                      <th className="px-4 py-3 font-medium">Category</th>
                      <th className="px-4 py-3 font-medium">Vendor</th>
                      <th className="px-4 py-3 font-medium">Method</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium text-right">Amount</th>
                      <th className="px-4 py-3 text-right font-medium print-hidden-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses.map((e) => (
                      <tr key={e.id} className="border-b last:border-0">
                        <td className="px-4 py-3 whitespace-nowrap">{e.expenseDate}</td>
                        <td className="px-4 py-3">
                          <Link href={`/expenses/${e.id}`} className="font-medium text-accent hover:underline">
                            {e.description}
                          </Link>
                          {e.receiptFileName && (
                            <div className="text-xs text-muted-foreground">Receipt attached</div>
                          )}
                        </td>
                        <td className="px-4 py-3">{e.categoryName}</td>
                        <td className="px-4 py-3">{e.vendorName ?? '—'}</td>
                        <td className="px-4 py-3">{e.paymentMethod}</td>
                        <td className="px-4 py-3">
                          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', expenseStatusClasses(e.status))}>
                            {EXPENSE_STATUS_LABELS[e.status]}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-medium">{formatMoney(e.amountMinor, currency)}</td>
                        <td className="print-hidden-col px-4 py-3">
                          <div className="flex justify-end gap-1">
                            <Button asChild variant="ghost" size="sm">
                              <Link href={`/expenses/${e.id}`}>View</Link>
                            </Button>
                            {canRecord && e.status !== 'VOID' && (
                              <Button variant="ghost" size="sm" onClick={() => void handleVoid(e)}>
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
                  Page {page} of {totalPages} · {total} expense{total === 1 ? '' : 's'}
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
