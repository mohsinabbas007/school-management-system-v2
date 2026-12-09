'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type PublicExpenseCategory, type PublicVendor } from '@sms/shared';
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

export default function NewExpensePage() {
  const router = useRouter();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [categories, setCategories] = useState<PublicExpenseCategory[]>([]);
  const [vendors, setVendors] = useState<PublicVendor[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayStr());
  const [description, setDescription] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<(typeof PAYMENT_METHODS)[number]>('BANK');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listExpenseCategories().then(setCategories).catch(() => undefined);
    api.listVendors().then(setVendors).catch(() => undefined);
  }, []);

  async function handleSubmit() {
    const amountMinor = Math.round(parseFloat(amount) * 100);
    if (!categoryId) {
      setError('Choose a category.');
      return;
    }
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    if (!description.trim()) {
      setError('Enter a description.');
      return;
    }
    if (!expenseDate) {
      setError('Choose the expense date.');
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const created = await api.createExpense({
        categoryId,
        vendorId: vendorId || undefined,
        amountMinor,
        expenseDate,
        description: description.trim(),
        paymentMethod,
      });
      router.push(`/expenses/${created.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not record the expense.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link href="/expenses" className="text-sm text-accent hover:underline">
          ← Expenses
        </Link>
        <h2 className="text-2xl font-semibold tracking-tight">Record an expense</h2>
        <p className="text-muted-foreground">
          New expenses start as pending — an Admin approves them before they can be marked paid.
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
          <CardTitle>Expense details</CardTitle>
          <CardDescription>Amounts are in {currency}.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="expense-category">Category</Label>
            <select
              id="expense-category"
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">Choose a category</option>
              {categories
                .filter((c) => c.isActive)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <p className="text-xs text-muted-foreground">
              Categories are managed on the{' '}
              <Link href="/expenses/categories" className="text-accent hover:underline">
                categories page
              </Link>
              .
            </p>
          </div>

          <div className="space-y-1">
            <Label htmlFor="expense-vendor">Vendor (optional)</Label>
            <select
              id="expense-vendor"
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={vendorId}
              onChange={(e) => setVendorId(e.target.value)}
            >
              <option value="">No vendor</option>
              {vendors
                .filter((v) => v.isActive)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="expense-amount">Amount ({currency})</Label>
              <Input
                id="expense-amount"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="expense-date">Date</Label>
              <Input
                id="expense-date"
                type="date"
                max={todayStr()}
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="expense-description">Description</Label>
            <Input
              id="expense-description"
              placeholder="e.g. December electricity bill"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="expense-method">Payment method</Label>
            <select
              id="expense-method"
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as (typeof PAYMENT_METHODS)[number])}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" asChild>
              <Link href="/expenses">Cancel</Link>
            </Button>
            <Button disabled={saving} onClick={() => void handleSubmit()}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Record expense
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
