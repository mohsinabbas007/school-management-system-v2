'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react';
import { formatMoney, type PublicExpenseCategory } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function ExpenseCategoriesPage() {
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [categories, setCategories] = useState<PublicExpenseCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCategories(await api.listExpenseCategories());
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load categories.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate() {
    if (!name.trim()) {
      setNotice({ kind: 'error', message: 'Enter a category name.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const created = await api.createExpenseCategory({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      setCategories((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
      setName('');
      setDescription('');
      setNotice({ kind: 'success', message: `Category "${created.name}" created.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not create the category.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeactivate(id: string, categoryName: string) {
    setNotice(null);
    try {
      const updated = await api.deleteExpenseCategory(id);
      setCategories((prev) => prev.map((c) => (c.id === id ? updated : c)));
      setNotice({ kind: 'success', message: `Category "${categoryName}" deactivated.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not deactivate the category.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href="/expenses" className="text-sm text-accent hover:underline">
          ← Expenses
        </Link>
        <h2 className="text-2xl font-semibold tracking-tight">Expense categories</h2>
        <p className="text-muted-foreground">
          Categories group spending in the reports. Salaries are not a category — payroll is Module 6.
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>New category</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1 space-y-1">
            <Label htmlFor="category-name">Name</Label>
            <Input
              id="category-name"
              placeholder="e.g. Utilities"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="min-w-48 flex-1 space-y-1">
            <Label htmlFor="category-description">Description (optional)</Label>
            <Input
              id="category-description"
              placeholder="e.g. Power, water, internet"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <Button disabled={saving} onClick={() => void handleCreate()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Add category
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading categories" />
            </div>
          ) : categories.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No categories yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Category</th>
                    <th className="px-4 py-3 font-medium">Description</th>
                    <th className="px-4 py-3 font-medium text-right">Expenses</th>
                    <th className="px-4 py-3 font-medium text-right">Total spent</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium text-right print-hidden-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((c) => (
                    <tr key={c.id} className="border-b last:border-0">
                      <td className="px-4 py-3 font-medium">{c.name}</td>
                      <td className="px-4 py-3 text-muted-foreground">{c.description ?? '—'}</td>
                      <td className="px-4 py-3 text-right">{c.expenseCount}</td>
                      <td className="px-4 py-3 text-right">{formatMoney(c.totalMinor, currency)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xs font-medium',
                            c.isActive
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {c.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="print-hidden-col px-4 py-3 text-right">
                        {c.isActive && (
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Deactivate (blocked while expenses reference this category)"
                            onClick={() => void handleDeactivate(c.id, c.name)}
                          >
                            <Trash2 className="size-4" /> Deactivate
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <CardDescription className="pt-4">
            Totals count approved and paid expenses only. A category with expenses cannot be deactivated.
          </CardDescription>
        </CardContent>
      </Card>
    </div>
  );
}
