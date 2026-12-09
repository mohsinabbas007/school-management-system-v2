'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  Plus,
  Printer,
} from 'lucide-react';
import {
  formatMoney,
  INVOICE_STATUS_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  type PaymentMethod,
  type PublicInvoice,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { ThreeCopyReceipt } from '@/components/fees/three-copy-receipt';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { invoiceStatusClasses } from '@/lib/fees';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [invoice, setInvoice] = useState<PublicInvoice | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [payReference, setPayReference] = useState('');
  const [paying, setPaying] = useState(false);

  const [showVoid, setShowVoid] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  const [showAddItem, setShowAddItem] = useState(false);
  const [itemDescription, setItemDescription] = useState('');
  const [itemAmount, setItemAmount] = useState('');
  const [itemSource, setItemSource] = useState<'FEE' | 'INVENTORY'>('FEE');
  const [addingItem, setAddingItem] = useState(false);
  // 3-copy receipt (Phase 7): father's name + bank IBAN, loaded best-effort.
  const [fatherName, setFatherName] = useState<string | null>(null);
  const [bank, setBank] = useState<{ bankName: string | null; accountTitle: string | null; bankIban: string | null }>({
    bankName: null,
    accountTitle: null,
    bankIban: null,
  });
  const [printReceipt, setPrintReceipt] = useState(false);

  const loadInvoice = useCallback(async () => {
    setLoading(true);
    try {
      const inv = await api.getInvoice(id);
      setInvoice(inv);
      // Father's name for the receipt — from the student detail.
      api
        .getStudent(inv.student.id)
        .then((s) => {
          const father =
            s.guardians.find((g) => g.relationship === 'FATHER') ??
            s.guardians.find((g) => g.isPrimary) ??
            s.guardians[0];
          setFatherName(father?.name ?? null);
        })
        .catch(() => setFatherName(null));
      if (canManage) {
        api
          .getSettings()
          .then((row) => {
            const r = row as unknown as { bankName: string | null; accountTitle: string | null; bankIban: string | null };
            setBank({ bankName: r.bankName, accountTitle: r.accountTitle, bankIban: r.bankIban });
          })
          .catch(() => undefined);
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the invoice.',
      });
    } finally {
      setLoading(false);
    }
  }, [id, canManage]);

  useEffect(() => {
    void loadInvoice();
  }, [loadInvoice]);

  // Print the 3-copy receipt, then clear the flag.
  useEffect(() => {
    if (!printReceipt) return;
    const t = window.setTimeout(() => window.print(), 60);
    const clear = () => setPrintReceipt(false);
    window.addEventListener('afterprint', clear);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('afterprint', clear);
    };
  }, [printReceipt]);

  async function handlePay(e: React.FormEvent) {
    e.preventDefault();
    if (!invoice) return;
    const amountMinor = Math.round(parseFloat(payAmount) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setNotice({ kind: 'error', message: 'Enter a payment amount greater than zero.' });
      return;
    }
    if (amountMinor > invoice.outstandingMinor) {
      setNotice({
        kind: 'error',
        message: `That payment exceeds the outstanding balance of ${formatMoney(invoice.outstandingMinor, currency)}.`,
      });
      return;
    }
    setPaying(true);
    setNotice(null);
    try {
      const payment = await api.recordPayment({
        invoiceId: invoice.id,
        amountMinor,
        method: payMethod,
        reference: payReference || undefined,
      });
      setNotice({
        kind: 'success',
        message: `Payment of ${formatMoney(payment.amountMinor, currency)} recorded. Receipt ${payment.receipt?.receiptNo ?? ''}.`,
      });
      setPayAmount('');
      setPayReference('');
      await loadInvoice();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not record the payment.',
      });
    } finally {
      setPaying(false);
    }
  }

  async function handleVoid() {
    if (!invoice || !voidReason.trim()) return;
    setVoiding(true);
    setNotice(null);
    try {
      const updated = await api.voidInvoice(invoice.id, voidReason.trim());
      setInvoice(updated);
      setShowVoid(false);
      setVoidReason('');
      setNotice({ kind: 'success', message: `Invoice ${updated.invoiceNo} voided. Payments stay on record.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not void the invoice.',
      });
    } finally {
      setVoiding(false);
    }
  }

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    if (!invoice) return;
    const amountMinor = Math.round(parseFloat(itemAmount) * 100);
    if (!itemDescription.trim() || !Number.isFinite(amountMinor) || amountMinor <= 0) {
      setNotice({ kind: 'error', message: 'Enter a description and an amount greater than zero.' });
      return;
    }
    setAddingItem(true);
    setNotice(null);
    try {
      const updated = await api.addInvoiceItem(invoice.id, {
        description: itemDescription.trim(),
        amountMinor,
        sourceType: itemSource,
      });
      setInvoice(updated);
      setShowAddItem(false);
      setItemDescription('');
      setItemAmount('');
      setNotice({ kind: 'success', message: 'Line item added.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not add the line item.',
      });
    } finally {
      setAddingItem(false);
    }
  }

  async function handleReceiptDownload(receiptId: string) {
    try {
      ApiClient.saveFile(await api.downloadReceipt(receiptId));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not download the receipt.',
      });
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading invoice" />
      </div>
    );
  }

  if (!invoice) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>Invoice not found.</AlertDescription>
      </Alert>
    );
  }

  const isVoid = invoice.status === 'VOID';
  const isPaid = invoice.status === 'PAID';

  return (
    <div className="space-y-6">
      {printReceipt && (
        <ThreeCopyReceipt
          data={{
            studentName: `${invoice.student.firstName} ${invoice.student.lastName}`,
            admissionNo: invoice.student.admissionNo,
            className: `${invoice.className} ${invoice.sectionName}`,
            fatherName,
            invoiceNo: invoice.invoiceNo,
            periodLabel: invoice.periodLabel,
            date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
            items: invoice.items,
            netPayableMinor: invoice.totalMinor,
            statusLabel: INVOICE_STATUS_LABELS[invoice.status],
            outstandingMinor: invoice.outstandingMinor,
            bankName: bank.bankName,
            accountTitle: bank.accountTitle,
            bankIban: bank.bankIban,
          }}
        />
      )}
      {/* When printing the 3-copy receipt, this whole screen block is hidden
          on paper (see .printing-receipt in globals.css). */}
      <div className={printReceipt ? 'printing-receipt space-y-6' : 'space-y-6'}>
      {/* Paper header — only visible on the printout. */}
      <PrintHeader
        title={`Fee invoice ${invoice.invoiceNo}`}
        subtitle={`${invoice.student.firstName} ${invoice.student.lastName} (${invoice.student.admissionNo}) · ${invoice.className} ${invoice.sectionName} · ${invoice.periodLabel}`}
      />

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/fees" className="text-sm text-accent hover:underline">
            ← All invoices
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">
            Invoice {invoice.invoiceNo}
          </h2>
          <p className="text-muted-foreground">
            {invoice.student.firstName} {invoice.student.lastName} ({invoice.student.admissionNo}) ·{' '}
            {invoice.className} {invoice.sectionName} · {invoice.periodLabel}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintButton label="Print invoice" />
          <Button
            variant="outline"
            className="border-violet-600 text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950"
            onClick={() => setPrintReceipt(true)}
          >
            <Printer className="size-4" /> Print receipt (3 copies)
          </Button>
          <Link href={`/students/${invoice.student.id}/fees`}>
            <Button variant="outline">Fee account</Button>
          </Link>
          {canManage && !isVoid && (
            <Button variant="destructive" onClick={() => setShowVoid((v) => !v)}>
              Void invoice
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? (
            <AlertTriangle className="size-4" />
          ) : (
            <CheckCircle2 className="size-4" />
          )}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {showVoid && canManage && (
        <Card className="no-print border-destructive/40">
          <CardHeader>
            <CardTitle>Void this invoice</CardTitle>
            <CardDescription>
              Voiding keeps the full history: the invoice and its payments stay on record,
              marked void. A reason is required.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1 space-y-1">
              <Label htmlFor="void-reason">Reason</Label>
              <Input
                id="void-reason"
                placeholder="e.g. Issued to the wrong student"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
              />
            </div>
            <Button variant="destructive" disabled={!voidReason.trim() || voiding} onClick={() => void handleVoid()}>
              {voiding ? <Loader2 className="size-4 animate-spin" /> : null}
              Confirm void
            </Button>
            <Button variant="outline" onClick={() => setShowVoid(false)}>
              Cancel
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader>
            <CardTitle>Line items</CardTitle>
            <CardDescription>
              Copied from the fee structure at generation; discounts reduce the invoice before
              fines are computed.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Description</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {invoice.items.map((item) => (
                    <tr key={item.id} className="border-b last:border-0">
                      <td className="px-4 py-3">{item.description}</td>
                      <td className="px-4 py-3 text-muted-foreground">{item.sourceType}</td>
                      <td
                        className={cn(
                          'px-4 py-3 text-right',
                          item.amountMinor < 0 && 'text-emerald-700 dark:text-emerald-400',
                        )}
                      >
                        {formatMoney(item.amountMinor, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="mt-4 space-y-1 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Invoice total</dt>
                <dd className="font-medium">{formatMoney(invoice.totalMinor, currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Paid</dt>
                <dd>{formatMoney(invoice.paidMinor, currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Outstanding</dt>
                <dd className="font-semibold">{formatMoney(invoice.outstandingMinor, currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Due date</dt>
                <dd>
                  {invoice.dueDate}
                  {invoice.daysOverdue > 0 ? ` (${invoice.daysOverdue} day${invoice.daysOverdue === 1 ? '' : 's'} overdue)` : ''}
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Status</dt>
                <dd>
                  <span
                    className={cn(
                      'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                      invoiceStatusClasses(invoice.status),
                    )}
                  >
                    {INVOICE_STATUS_LABELS[invoice.status]}
                  </span>
                </dd>
              </div>
              {invoice.voidReason && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Void reason</dt>
                  <dd>{invoice.voidReason}</dd>
                </div>
              )}
            </dl>
            {canManage && !isVoid && !isPaid && (
              <div className="mt-4">
                <Button variant="outline" size="sm" onClick={() => setShowAddItem((v) => !v)}>
                  <Plus className="size-4" /> Add a line item
                </Button>
                {showAddItem && (
                  <form onSubmit={handleAddItem} className="mt-3 flex flex-wrap items-end gap-3 rounded-md border p-3">
                    <div className="min-w-48 flex-1 space-y-1">
                      <Label htmlFor="item-description">Description</Label>
                      <Input
                        id="item-description"
                        placeholder="e.g. Transport — December"
                        value={itemDescription}
                        onChange={(e) => setItemDescription(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="item-amount">Amount</Label>
                      <Input
                        id="item-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0.00"
                        value={itemAmount}
                        onChange={(e) => setItemAmount(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="item-source">Type</Label>
                      <select
                        id="item-source"
                        className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                        value={itemSource}
                        onChange={(e) => setItemSource(e.target.value as 'FEE' | 'INVENTORY')}
                      >
                        <option value="FEE">Fee</option>
                        <option value="INVENTORY">Inventory charge</option>
                      </select>
                    </div>
                    <Button type="submit" disabled={addingItem}>
                      {addingItem ? <Loader2 className="size-4 animate-spin" /> : null}
                      Add
                    </Button>
                  </form>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-6">
          {canManage && !isVoid && !isPaid && (
            <Card className="no-print">
              <CardHeader>
                <CardTitle>Record a payment</CardTitle>
                <CardDescription>
                  Partial payments are allowed. Overpayment is rejected.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handlePay} className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="pay-amount">Amount ({currency})</Label>
                    <Input
                      id="pay-amount"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={formatMoney(invoice.outstandingMinor, currency)}
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">
                      Outstanding: {formatMoney(invoice.outstandingMinor, currency)}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="pay-method">Method</Label>
                    <select
                      id="pay-method"
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    >
                      {PAYMENT_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {PAYMENT_METHOD_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="pay-reference">Reference (optional)</Label>
                    <Input
                      id="pay-reference"
                      placeholder="Bank reference, cheque no…"
                      value={payReference}
                      onChange={(e) => setPayReference(e.target.value)}
                    />
                  </div>
                  <Button type="submit" disabled={paying} className="w-full">
                    {paying ? <Loader2 className="size-4 animate-spin" /> : null}
                    Record payment
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Payments</CardTitle>
              <CardDescription>
                {invoice.payments.length === 0
                  ? 'No payments recorded yet.'
                  : `${invoice.payments.length} payment${invoice.payments.length === 1 ? '' : 's'} on this invoice.`}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {invoice.payments.map((payment) => (
                <div key={payment.id} className="rounded-md border p-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{formatMoney(payment.amountMinor, currency)}</span>
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                        payment.status === 'POSTED'
                          ? 'bg-accent/15 text-accent'
                          : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {payment.status === 'POSTED' ? 'Posted' : 'Void'}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {PAYMENT_METHOD_LABELS[payment.method]}
                    {payment.reference ? ` · ${payment.reference}` : ''} ·{' '}
                    {new Date(payment.paidAt).toLocaleDateString()}
                    {payment.receivedByName ? ` · ${payment.receivedByName}` : ''}
                  </p>
                  {payment.voidReason && (
                    <p className="mt-1 text-muted-foreground">Void reason: {payment.voidReason}</p>
                  )}
                  {payment.receipt && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="no-print mt-2"
                      onClick={() => void handleReceiptDownload(payment.receipt!.id)}
                    >
                      <Download className="size-4" /> Receipt {payment.receipt.receiptNo} (PDF)
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
    </div>
  );
}
