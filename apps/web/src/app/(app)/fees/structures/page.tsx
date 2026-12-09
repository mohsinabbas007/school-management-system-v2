'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  BILLING_CYCLES,
  BILLING_CYCLE_LABELS,
  formatMoney,
  type BillingCycle,
  type PublicClass,
  type PublicFeeStructure,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';
import { api, ApiClientError } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';

type Notice = { kind: 'success' | 'error'; message: string } | null;

interface ComponentRow {
  key: number;
  name: string;
  amount: string;
  isOptional: boolean;
}

let rowKey = 0;

export default function FeeStructuresPage() {
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [structures, setStructures] = useState<PublicFeeStructure[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();
  const toast = useToast();

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<PublicFeeStructure | null>(null);
  const [formClassId, setFormClassId] = useState('');
  const [formName, setFormName] = useState('');
  const [formCycle, setFormCycle] = useState<BillingCycle>('MONTHLY');
  const [components, setComponents] = useState<ComponentRow[]>([]);
  const [saving, setSaving] = useState(false);

  const loadStructures = useCallback(async () => {
    setLoading(true);
    try {
      setStructures(await api.listFeeStructures());
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load fee structures.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
    void loadStructures();
  }, [loadStructures]);

  function openCreate() {
    setEditing(null);
    setFormClassId('');
    setFormName('');
    setFormCycle('MONTHLY');
    setComponents([
      { key: rowKey++, name: 'Tuition', amount: '', isOptional: false },
      { key: rowKey++, name: 'Exam fee', amount: '', isOptional: false },
    ]);
    setShowForm(true);
  }

  function openEdit(structure: PublicFeeStructure) {
    setEditing(structure);
    setFormClassId(structure.classId);
    setFormName(structure.name);
    setFormCycle(structure.billingCycle);
    setComponents(
      structure.components.map((c) => ({
        key: rowKey++,
        name: c.name,
        amount: (c.amountMinor / 100).toString(),
        isOptional: c.isOptional,
      })),
    );
    setShowForm(true);
  }

  function updateComponent(key: number, patch: Partial<ComponentRow>) {
    setComponents((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const parsed = components.map((c) => ({
      name: c.name.trim(),
      amountMinor: Math.round(parseFloat(c.amount) * 100),
      isOptional: c.isOptional,
    }));
    if (!formName.trim()) {
      setNotice({ kind: 'error', message: 'Enter a structure name.' });
      return;
    }
    if (parsed.some((c) => !c.name || !Number.isFinite(c.amountMinor) || c.amountMinor < 0)) {
      setNotice({ kind: 'error', message: 'Each component needs a name and a valid amount.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      if (editing) {
        await api.updateFeeStructure(editing.id, { name: formName.trim(), billingCycle: formCycle, components: parsed });
        setNotice({ kind: 'success', message: 'Fee structure updated. Issued invoices keep their copied lines.' });
      } else {
        if (!formClassId) {
          setNotice({ kind: 'error', message: 'Choose a class.' });
          setSaving(false);
          return;
        }
        await api.createFeeStructure({
          classId: formClassId,
          name: formName.trim(),
          billingCycle: formCycle,
          components: parsed,
        });
        setNotice({ kind: 'success', message: 'Fee structure created.' });
      }
      setShowForm(false);
      setEditing(null);
      await loadStructures();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save the fee structure.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(structure: PublicFeeStructure) {
    if (
      !(await confirm({
        title: `Delete the fee structure “${structure.name}”?`,
        description: 'Issued invoices keep their copied lines. This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    setNotice(null);
    try {
      await api.deleteFeeStructure(structure.id);
      toast.success('Fee structure deleted.');
      await loadStructures();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the fee structure.',
      });
    }
  }

  const classesWithoutStructure = classes.filter(
    (c) => !structures.some((s) => s.classId === c.id),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/fees" className="text-sm text-accent hover:underline">
            ← Invoices
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">Fee structures</h2>
          <p className="text-muted-foreground">
            One structure per class per year. Invoices copy the components at generation, so
            editing a structure never rewrites an issued invoice.
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="size-4" /> New structure
        </Button>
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
      {dialog}

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>{editing ? 'Edit fee structure' : 'New fee structure'}</CardTitle>
            <CardDescription>
              Optional components are not copied onto generated invoices — add them to
              individual invoices by hand instead.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex flex-wrap gap-3">
                <div className="min-w-48 space-y-1">
                  <Label htmlFor="structure-class">Class</Label>
                  <select
                    id="structure-class"
                    className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                    value={formClassId}
                    disabled={!!editing}
                    onChange={(e) => setFormClassId(e.target.value)}
                  >
                    <option value="">Choose a class…</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id} disabled={structures.some((s) => s.classId === c.id)}>
                        {c.name}
                        {structures.some((s) => s.classId === c.id) ? ' (has a structure)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="min-w-64 flex-1 space-y-1">
                  <Label htmlFor="structure-name">Name</Label>
                  <Input
                    id="structure-name"
                    placeholder="e.g. Class-1 monthly fees 2026-27"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="structure-cycle">Billing cycle</Label>
                  <select
                    id="structure-cycle"
                    className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                    value={formCycle}
                    onChange={(e) => setFormCycle(e.target.value as BillingCycle)}
                  >
                    {BILLING_CYCLES.map((b) => (
                      <option key={b} value={b}>
                        {BILLING_CYCLE_LABELS[b]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Fee components</Label>
                {components.map((c) => (
                  <div key={c.key} className="flex flex-wrap items-center gap-2">
                    <Input
                      className="min-w-40 flex-1"
                      placeholder="Component name"
                      value={c.name}
                      onChange={(e) => updateComponent(c.key, { name: e.target.value })}
                    />
                    <Input
                      className="w-32"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={`Amount (${currency})`}
                      value={c.amount}
                      onChange={(e) => updateComponent(c.key, { amount: e.target.value })}
                    />
                    <label className="flex items-center gap-1 text-sm">
                      <input
                        type="checkbox"
                        checked={c.isOptional}
                        onChange={(e) => updateComponent(c.key, { isOptional: e.target.checked })}
                      />
                      Optional
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={components.length <= 1}
                      onClick={() => setComponents((rows) => rows.filter((r) => r.key !== c.key))}
                      aria-label="Remove component"
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setComponents((rows) => [...rows, { key: rowKey++, name: '', amount: '', isOptional: false }])
                  }
                >
                  <Plus className="size-4" /> Add component
                </Button>
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                  {editing ? 'Save changes' : 'Create structure'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowForm(false);
                    setEditing(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Structures</CardTitle>
          <CardDescription>
            {classesWithoutStructure.length > 0
              ? `Classes without a structure: ${classesWithoutStructure.map((c) => c.name).join(', ')}.`
              : 'Every class has a fee structure.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading structures" />
            </div>
          ) : structures.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed py-16 text-center">
              <p className="font-medium">No fee structures yet</p>
              <p className="text-sm text-muted-foreground">
                Create one per class so monthly invoices can be generated.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {structures.map((s) => (
                <div key={s.id} className="rounded-md border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">
                        {s.className} — {s.name}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {BILLING_CYCLE_LABELS[s.billingCycle]} · {s.invoiceCount} invoice
                        {s.invoiceCount === 1 ? '' : 's'} issued
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => openEdit(s)}>
                        <Pencil className="size-4" /> Edit
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={s.invoiceCount > 0}
                        title={s.invoiceCount > 0 ? 'Cannot delete a structure with issued invoices' : undefined}
                        onClick={() => void handleDelete(s)}
                      >
                        <Trash2 className="size-4" /> Delete
                      </Button>
                    </div>
                  </div>
                  <ul className="mt-2 space-y-1 text-sm">
                    {s.components.map((c) => (
                      <li key={c.id} className="flex justify-between gap-2">
                        <span>
                          {c.name}
                          {c.isOptional ? ' (optional)' : ''}
                        </span>
                        <span>{formatMoney(c.amountMinor, currency)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
