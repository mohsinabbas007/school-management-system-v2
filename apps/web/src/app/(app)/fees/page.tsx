'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Ban, CheckCircle2, Loader2, Plus, Search } from 'lucide-react';
import {
  formatMoney,
  INVOICE_STATUSES,
  INVOICE_STATUS_LABELS,
  type GenerateInvoicesResult,
  type InvoiceStatus,
  type Paginated,
  type PublicClass,
  type PublicInvoice,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useReason } from '@/components/ui/reason-dialog';
import { invoiceStatusClasses } from '@/lib/fees';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

function currentPeriod(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function InvoicesPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';
  const { askReason, dialog: reasonDialog } = useReason();

  /** Phase 4 — row actions: voiding needs an audited reason (see ReasonDialog). */
  async function handleVoid(inv: PublicInvoice) {
    const reason = await askReason({
      title: `Void invoice ${inv.invoiceNo}?`,
      description: `${inv.student.firstName} ${inv.student.lastName} · ${formatMoney(inv.totalMinor, currency)} · the invoice is kept for history, marked VOID.`,
      confirmLabel: 'Void invoice',
    });
    if (reason === null) return;
    setNotice(null);
    try {
      await api.voidInvoice(inv.id, reason);
      setNotice({ kind: 'success', message: `Invoice ${inv.invoiceNo} has been voided.` });
      void loadInvoices();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not void the invoice.',
      });
    }
  }

  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [invoices, setInvoices] = useState<PublicInvoice[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [periodFilter, setPeriodFilter] = useState(currentPeriod());
  const [statusFilter, setStatusFilter] = useState<InvoiceStatus | ''>('');

  const [generatePeriod, setGeneratePeriod] = useState(currentPeriod());
  const [generateClass, setGenerateClass] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generateResult, setGenerateResult] = useState<GenerateInvoicesResult | null>(null);
  const [applyingFines, setApplyingFines] = useState(false);

  const totalPages = Math.max(1, Math.ceil(total / 20));

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    try {
      const result: Paginated<PublicInvoice> = await api.listInvoices({
        page,
        pageSize: 20,
        search: search || undefined,
        classId: classFilter || undefined,
        period: periodFilter || undefined,
        status: statusFilter || undefined,
      });
      setInvoices(result.data);
      setTotal(result.meta.total);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load invoices.',
      });
    } finally {
      setLoading(false);
    }
  }, [page, search, classFilter, periodFilter, statusFilter]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadInvoices();
  }, [loadInvoices]);

  async function handleGenerate() {
    if (!generatePeriod) return;
    setGenerating(true);
    setNotice(null);
    setGenerateResult(null);
    try {
      const result = await api.generateInvoices({
        period: generatePeriod,
        classId: generateClass || undefined,
      });
      setGenerateResult(result);
      setNotice({
        kind: 'success',
        message: `Generated ${result.generated} invoice${result.generated === 1 ? '' : 's'} for ${generatePeriod}. ${result.skippedExisting} already existed.`,
      });
      void loadInvoices();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not generate invoices.',
      });
    } finally {
      setGenerating(false);
    }
  }

  async function handleApplyFines() {
    setApplyingFines(true);
    setNotice(null);
    try {
      const result = await api.applyLateFines({});
      setNotice({
        kind: 'success',
        message:
          result.fined > 0
            ? `Applied late fines to ${result.fined} invoice${result.fined === 1 ? '' : 's'} (${formatMoney(result.totalFineMinor, currency)}).`
            : 'No overdue invoices needed a late fine.',
      });
      void loadInvoices();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not apply late fines.',
      });
    } finally {
      setApplyingFines(false);
    }
  }

  const outstandingTotal = invoices.reduce((sum, i) => sum + i.outstandingMinor, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fees — Invoices"
        description="Monthly invoices, payments and outstanding balances."
        actions={
          canManage ? (
            <>
              <Link href="/fees/structures">
                <Button variant="outline">Fee structures</Button>
              </Link>
              <Link href="/fees/discounts">
                <Button variant="outline">Discounts</Button>
              </Link>
              <Link href="/fees/late-fines">
                <Button variant="outline">Late fines</Button>
              </Link>
              <Link href="/fees/reports">
                <Button variant="outline">Reports</Button>
              </Link>
            </>
          ) : undefined
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'} className="no-print">
          {notice.kind === 'error' ? (
            <AlertTriangle className="size-4" />
          ) : (
            <CheckCircle2 className="size-4" />
          )}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {canManage && (
        // Phase 5 — the generate-invoices form is an action, not a
        // document; it never belongs on paper.
        <Card className="no-print">
          <CardHeader>
            <CardTitle>Generate monthly invoices</CardTitle>
            <CardDescription>
              Idempotent: re-running a month never duplicates an invoice. Invoices copy the
              class fee structure and apply each student&apos;s discounts.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <Label htmlFor="generate-period">Billing month</Label>
                <Input
                  id="generate-period"
                  type="month"
                  value={generatePeriod}
                  onChange={(e) => setGeneratePeriod(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="generate-class">Class</Label>
                <select
                  id="generate-class"
                  className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={generateClass}
                  onChange={(e) => setGenerateClass(e.target.value)}
                >
                  <option value="">Whole school</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button onClick={() => void handleGenerate()} disabled={generating || !generatePeriod}>
                {generating ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Generate invoices
              </Button>
              <Button variant="outline" onClick={() => void handleApplyFines()} disabled={applyingFines}>
                {applyingFines ? <Loader2 className="size-4 animate-spin" /> : null}
                Apply late fines
              </Button>
            </div>
            {generateResult && generateResult.classesWithoutStructure.length > 0 && (
              <p className="text-sm text-muted-foreground">
                No monthly fee structure for:{' '}
                {generateResult.classesWithoutStructure.map((c) => c.className).join(', ')} — set
                one up under Fee structures first.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Invoices</CardTitle>
          <CardDescription>
            {canManage
              ? 'Filter by class, month or status. Outstanding balances are always derived from payments.'
              : 'Your invoices and outstanding balances.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              void loadInvoices();
            }}
            className="no-print flex flex-wrap items-end gap-3"
          >
            <div className="min-w-52 flex-1 space-y-1">
              <Label htmlFor="invoice-search">Search</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="invoice-search"
                  className="pl-9"
                  placeholder="Student name, admission no, invoice no…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="class-filter">Class</Label>
              <select
                id="class-filter"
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
              <Label htmlFor="period-filter">Month</Label>
              <Input
                id="period-filter"
                type="month"
                value={periodFilter}
                onChange={(e) => {
                  setPeriodFilter(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="status-filter">Status</Label>
              <select
                id="status-filter"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as InvoiceStatus | '');
                  setPage(1);
                }}
              >
                <option value="">All statuses</option>
                {INVOICE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {INVOICE_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <Button type="submit" variant="secondary">
              Search
            </Button>
          </form>

          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading invoices" />
            </div>
          ) : invoices.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed py-16 text-center">
              <p className="font-medium">No invoices found</p>
              <p className="text-sm text-muted-foreground">
                {canManage
                  ? 'Generate invoices for a month above, or try different filters.'
                  : 'No invoices match these filters.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Invoice</th>
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Class</th>
                    <th className="px-4 py-3 font-medium">Due date</th>
                    <th className="px-4 py-3 font-medium text-right">Total</th>
                    <th className="px-4 py-3 font-medium text-right">Paid</th>
                    <th className="px-4 py-3 font-medium text-right">Outstanding</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">
                        <Link href={`/fees/${inv.id}`} className="text-accent hover:underline">
                          {inv.invoiceNo}
                        </Link>
                        <div className="text-xs text-muted-foreground">{inv.periodLabel}</div>
                      </td>
                      <td className="px-4 py-3 font-medium">
                        <Link href={`/fees/${inv.id}`} className="hover:underline">
                          {inv.student.firstName} {inv.student.lastName}
                        </Link>
                        <div className="text-xs text-muted-foreground">{inv.student.admissionNo}</div>
                      </td>
                      <td className="px-4 py-3">
                        {inv.className} {inv.sectionName}
                      </td>
                      <td className="px-4 py-3">{inv.dueDate}</td>
                      <td className="px-4 py-3 text-right">{formatMoney(inv.totalMinor, currency)}</td>
                      <td className="px-4 py-3 text-right">{formatMoney(inv.paidMinor, currency)}</td>
                      <td className="px-4 py-3 text-right font-medium">
                        {formatMoney(inv.outstandingMinor, currency)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                            invoiceStatusClasses(inv.status),
                          )}
                        >
                          {INVOICE_STATUS_LABELS[inv.status]}
                          {inv.daysOverdue > 0 ? ` · ${inv.daysOverdue}d` : ''}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/fees/${inv.id}`}>View</Link>
                          </Button>
                          {canManage && inv.status !== 'VOID' && (
                            <Button variant="ghost" size="sm" onClick={() => void handleVoid(inv)}>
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
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>
              Page {page} of {totalPages} · {total} invoice{total === 1 ? '' : 's'}
              {invoices.length > 0 && ` · Outstanding on this page: ${formatMoney(outstandingTotal, currency)}`}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
      {reasonDialog}
    </div>
  );
}
