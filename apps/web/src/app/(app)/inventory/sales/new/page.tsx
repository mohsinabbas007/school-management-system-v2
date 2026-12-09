'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Plus, Trash2 } from 'lucide-react';
import {
  INVENTORY_BILLING_TYPE_LABELS,
  PAYMENT_METHODS,
  formatMoney,
  type PaymentMethod,
  type PublicInventoryItem,
  type PublicInvoice,
  type PublicStudent,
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
}

const emptyLine = (): LineRow => ({ variantId: '', quantity: '1' });

export default function NewSalePage() {
  const router = useRouter();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [items, setItems] = useState<PublicInventoryItem[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentResults, setStudentResults] = useState<PublicStudent[]>([]);
  const [searching, setSearching] = useState(false);
  const [student, setStudent] = useState<PublicStudent | null>(null);

  const [saleDate, setSaleDate] = useState(todayStr());
  const [billingType, setBillingType] = useState<'DIRECT' | 'INVOICE'>('DIRECT');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [lines, setLines] = useState<LineRow[]>([emptyLine()]);
  const [openInvoice, setOpenInvoice] = useState<PublicInvoice | null>(null);
  const [invoiceChecked, setInvoiceChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const variants = items.flatMap((item) =>
    item.variants
      .filter((v) => v.isActive)
      .map((v) => ({ ...v, itemName: item.name })),
  );

  useEffect(() => {
    api
      .listInventoryItems({ pageSize: 100 })
      .then((r) => setItems(r.data))
      .catch(() => undefined);
  }, []);

  // Look up the student's open invoice for the sale month, so the
  // charge-to-invoice toggle can show its exact effect.
  useEffect(() => {
    if (!student || billingType !== 'INVOICE' || !saleDate) {
      setOpenInvoice(null);
      setInvoiceChecked(false);
      return;
    }
    const period = saleDate.slice(0, 7);
    let cancelled = false;
    setInvoiceChecked(false);
    api
      .listInvoices({ studentId: student.id, period, pageSize: 10 })
      .then((r) => {
        if (cancelled) return;
        const open = r.data.find((i) => i.status === 'ISSUED' || i.status === 'PARTIALLY_PAID') ?? null;
        setOpenInvoice(open);
        setInvoiceChecked(true);
      })
      .catch(() => {
        if (!cancelled) setInvoiceChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [student, billingType, saleDate]);

  function setLine(index: number, patch: Partial<LineRow>) {
    setLines((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  const totalMinor = lines.reduce((sum, l) => {
    const variant = variants.find((v) => v.id === l.variantId);
    const qty = parseInt(l.quantity, 10);
    if (!variant || !Number.isInteger(qty)) return sum;
    return sum + qty * variant.unitPriceMinor;
  }, 0);

  async function handleStudentSearch() {
    if (!studentSearch.trim()) return;
    setSearching(true);
    try {
      const result = await api.listStudents({ search: studentSearch.trim(), pageSize: 10 });
      setStudentResults(result.data);
    } catch {
      setStudentResults([]);
    } finally {
      setSearching(false);
    }
  }

  async function handleSubmit() {
    if (!student) {
      setError('Choose a student first.');
      return;
    }
    if (!saleDate) {
      setError('Choose the sale date.');
      return;
    }
    if (lines.some((l) => !l.variantId)) {
      setError('Choose a variant for every line.');
      return;
    }
    const ids = lines.map((l) => l.variantId);
    if (new Set(ids).size !== ids.length) {
      setError('Each variant may appear only once per sale.');
      return;
    }
    const parsed = lines.map((l) => ({
      variantId: l.variantId,
      quantity: parseInt(l.quantity, 10),
    }));
    if (parsed.some((l) => !Number.isInteger(l.quantity) || l.quantity < 1)) {
      setError('Quantities must be at least 1.');
      return;
    }
    const over = parsed.find((l) => {
      const variant = variants.find((v) => v.id === l.variantId);
      return variant && l.quantity > variant.stock;
    });
    if (over) {
      const variant = variants.find((v) => v.id === over.variantId);
      setError(
        `Only ${variant?.stock ?? 0} of ${variant?.itemName} (${variant?.name}) on hand — issuing more is not allowed.`,
      );
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const created = await api.createInventorySale({
        studentId: student.id,
        saleDate,
        billingType,
        paymentMethod: billingType === 'DIRECT' ? paymentMethod : undefined,
        lines: parsed,
      });
      router.push(`/inventory/sales/${created.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not record the sale.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/inventory/sales" className="text-sm text-accent hover:underline">
          ← Sales &amp; issues
        </Link>
        <h2 className="text-2xl font-semibold tracking-tight">Record a sale / issue</h2>
        <p className="text-muted-foreground">
          Issuing deducts stock immediately. Stock can never go below zero.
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
          <CardTitle>Student</CardTitle>
          <CardDescription>The student must be enrolled in the current academic year.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {student ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
              <div>
                <p className="font-medium">
                  {student.firstName} {student.lastName}
                </p>
                <p className="text-sm text-muted-foreground">
                  {student.admissionNo}
                  {student.currentEnrollment
                    ? ` · ${student.currentEnrollment.className}${student.currentEnrollment.sectionName ? `-${student.currentEnrollment.sectionName}` : ''}`
                    : ''}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setStudent(null)}>
                Change
              </Button>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <Input
                  placeholder="Search by name or admission no."
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleStudentSearch();
                  }}
                />
                <Button variant="outline" disabled={searching} onClick={() => void handleStudentSearch()}>
                  {searching ? <Loader2 className="size-4 animate-spin" /> : 'Search'}
                </Button>
              </div>
              {studentResults.length > 0 && (
                <ul className="divide-y rounded-md border">
                  {studentResults.map((s) => (
                    <li key={s.id}>
                      <button
                        className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                        onClick={() => {
                          setStudent(s);
                          setStudentResults([]);
                        }}
                      >
                        <span className="font-medium">
                          {s.firstName} {s.lastName}
                        </span>{' '}
                        <span className="text-muted-foreground">
                          {s.admissionNo}
                          {s.currentEnrollment ? ` · ${s.currentEnrollment.className}` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Items</CardTitle>
          <CardDescription>Prices are the current selling prices, snapshotted on the sale.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {lines.map((l, i) => {
            const variant = variants.find((v) => v.id === l.variantId);
            return (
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
                        {v.itemName} ({v.name}) — {v.sku} · {v.stock} on hand · {formatMoney(v.unitPriceMinor, currency)}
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
                    max={variant?.stock}
                    value={l.quantity}
                    onChange={(e) => setLine(i, { quantity: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Line total</Label>
                  <p className="flex h-9 items-center text-sm font-medium">
                    {variant
                      ? formatMoney(variant.unitPriceMinor * (parseInt(l.quantity, 10) || 0), currency)
                      : '—'}
                  </p>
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
            );
          })}
          <div className="flex items-center justify-between">
            <Button variant="outline" onClick={() => setLines((rows) => [...rows, emptyLine()])}>
              <Plus className="size-4" /> Add line
            </Button>
            <p className="text-sm font-medium">Total: {formatMoney(totalMinor, currency)}</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Billing</CardTitle>
          <CardDescription>How the student pays for this issue.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="sale-date">Sale date</Label>
              <Input
                id="sale-date"
                type="date"
                value={saleDate}
                onChange={(e) => setSaleDate(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="billing-type">Billing</Label>
              <select
                id="billing-type"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={billingType}
                onChange={(e) => setBillingType(e.target.value as 'DIRECT' | 'INVOICE')}
              >
                <option value="DIRECT">{INVENTORY_BILLING_TYPE_LABELS.DIRECT}</option>
                <option value="INVOICE">{INVENTORY_BILLING_TYPE_LABELS.INVOICE}</option>
              </select>
            </div>
          </div>

          {billingType === 'DIRECT' ? (
            <div className="space-y-1">
              <Label htmlFor="payment-method">Payment method</Label>
              <select
                id="payment-method"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                The sale is complete on issue — no invoice charge is created.
              </p>
            </div>
          ) : (
            <div className="rounded-md border bg-muted/50 p-3 text-sm">
              {student ? (
                invoiceChecked ? (
                  openInvoice ? (
                    <p>
                      This {formatMoney(totalMinor, currency)} will be added to the open invoice{' '}
                      <Link href={`/fees/${openInvoice.id}`} className="font-medium text-accent hover:underline">
                        {openInvoice.invoiceNo}
                      </Link>{' '}
                      ({openInvoice.periodLabel}) — outstanding goes from{' '}
                      {formatMoney(openInvoice.outstandingMinor, currency)} to{' '}
                      {formatMoney(openInvoice.outstandingMinor + totalMinor, currency)}.
                    </p>
                  ) : (
                    <p>
                      No open invoice for {saleDate.slice(0, 7)}. The charge will be held as
                      pending and added automatically to the next invoice generated for this
                      student.
                    </p>
                  )
                ) : (
                  <p>Checking the student&apos;s invoice…</p>
                )
              ) : (
                <p>Choose a student to see the invoice effect.</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Button disabled={saving} onClick={() => void handleSubmit()}>
        {saving && <Loader2 className="size-4 animate-spin" />}
        Record sale
      </Button>
    </div>
  );
}
