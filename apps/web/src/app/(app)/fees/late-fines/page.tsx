'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react';
import {
  formatMoney,
  LATE_FINE_TYPES,
  LATE_FINE_TYPE_LABELS,
  type LateFineType,
  type PublicLateFineRule,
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
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function LateFineRulesPage() {
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [rules, setRules] = useState<PublicLateFineRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();
  const toast = useToast();

  const [showForm, setShowForm] = useState(false);
  const [formType, setFormType] = useState<LateFineType>('PER_DAY');
  const [formValue, setFormValue] = useState('');
  const [formGraceDays, setFormGraceDays] = useState('3');
  const [formMaxMinor, setFormMaxMinor] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      setRules(await api.listLateFineRules());
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load late-fine rules.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const value = formType === 'PERCENT' ? parseInt(formValue, 10) : Math.round(parseFloat(formValue) * 100);
    const graceDays = parseInt(formGraceDays, 10);
    const maxMinor = formMaxMinor.trim() ? Math.round(parseFloat(formMaxMinor) * 100) : null;
    if (!Number.isFinite(value) || value < 1) {
      setNotice({ kind: 'error', message: 'Enter a value of at least 1.' });
      return;
    }
    if (formType === 'PERCENT' && value > 100) {
      setNotice({ kind: 'error', message: 'A percentage fine cannot exceed 100.' });
      return;
    }
    if (!Number.isFinite(graceDays) || graceDays < 0) {
      setNotice({ kind: 'error', message: 'Grace days must be 0 or more.' });
      return;
    }
    if (maxMinor !== null && (!Number.isFinite(maxMinor) || maxMinor < 1)) {
      setNotice({ kind: 'error', message: 'The cap must be a positive amount.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await api.createLateFineRule({
        type: formType,
        value,
        graceDays,
        maxMinor,
        isActive: formActive,
      });
      setNotice({
        kind: 'success',
        message: formActive
          ? 'Late-fine rule created and activated (the previous active rule was deactivated).'
          : 'Late-fine rule created.',
      });
      setShowForm(false);
      setFormValue('');
      setFormMaxMinor('');
      await loadRules();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not create the rule.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(rule: PublicLateFineRule) {
    try {
      await api.updateLateFineRule(rule.id, { isActive: !rule.isActive });
      setNotice({
        kind: 'success',
        message: rule.isActive ? 'Rule deactivated. No fines will accrue until a rule is active.' : 'Rule activated.',
      });
      await loadRules();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update the rule.',
      });
    }
  }

  async function handleDelete(rule: PublicLateFineRule) {
    if (rule.isActive) {
      setNotice({ kind: 'error', message: 'Deactivate the rule before deleting it.' });
      return;
    }
    if (
      !(await confirm({
        title: 'Delete this late-fine rule?',
        description: 'This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    try {
      await api.deleteLateFineRule(rule.id);
      toast.success('Late-fine rule deleted.');
      await loadRules();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the rule.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/fees" className="text-sm text-accent hover:underline">
            ← Invoices
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">Late-fine rules</h2>
          <p className="text-muted-foreground">
            At most one rule is active at a time. Fines accrue only after the due date plus
            grace days, and land on the invoice as a separate line item.
          </p>
        </div>
        <Button onClick={() => setShowForm((v) => !v)}>
          <Plus className="size-4" /> New rule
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
            <CardTitle>New late-fine rule</CardTitle>
            <CardDescription>
              Percentage fines are a share of the invoice subtotal (fees minus discounts);
              per-day fines accrue for each day past due date plus grace days.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex flex-wrap gap-3">
                <div className="space-y-1">
                  <Label htmlFor="fine-type">Type</Label>
                  <select
                    id="fine-type"
                    className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as LateFineType)}
                  >
                    {LATE_FINE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {LATE_FINE_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fine-value">
                    Value {formType === 'PERCENT' ? '(%)' : `(${currency})`}
                  </Label>
                  <Input
                    id="fine-value"
                    type="number"
                    min="1"
                    max={formType === 'PERCENT' ? 100 : undefined}
                    step={formType === 'PERCENT' ? '1' : '0.01'}
                    placeholder={formType === 'PERCENT' ? '10' : '5.00'}
                    value={formValue}
                    onChange={(e) => setFormValue(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fine-grace">Grace days</Label>
                  <Input
                    id="fine-grace"
                    type="number"
                    min="0"
                    value={formGraceDays}
                    onChange={(e) => setFormGraceDays(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fine-cap">Cap per invoice ({currency}, optional)</Label>
                  <Input
                    id="fine-cap"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="No cap"
                    value={formMaxMinor}
                    onChange={(e) => setFormMaxMinor(e.target.value)}
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-1 text-sm">
                    <input
                      type="checkbox"
                      checked={formActive}
                      onChange={(e) => setFormActive(e.target.checked)}
                    />
                    Activate this rule
                  </label>
                </div>
              </div>
              <div className="flex gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                  Create rule
                </Button>
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Rules</CardTitle>
          <CardDescription>Only the active rule is used when fines are applied.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading rules" />
            </div>
          ) : rules.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed py-16 text-center">
              <p className="font-medium">No late-fine rules yet</p>
              <p className="text-sm text-muted-foreground">
                Without an active rule, overdue invoices never accrue a fine.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {rules.map((rule) => (
                <div key={rule.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4">
                  <div>
                    <p className="font-medium">
                      {LATE_FINE_TYPE_LABELS[rule.type]} —{' '}
                      {rule.type === 'PERCENT' ? `${rule.value}%` : formatMoney(rule.value, currency)}
                      {rule.type === 'PER_DAY' ? ' per day' : ''}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {rule.graceDays} grace day{rule.graceDays === 1 ? '' : 's'}
                      {rule.maxMinor !== null ? ` · capped at ${formatMoney(rule.maxMinor, currency)} per invoice` : ' · uncapped'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                        rule.isActive ? 'bg-accent/15 text-accent' : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {rule.isActive ? 'Active' : 'Inactive'}
                    </span>
                    <Button variant="outline" size="sm" onClick={() => void handleToggleActive(rule)}>
                      {rule.isActive ? 'Deactivate' : 'Activate'}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={rule.isActive}
                      title={rule.isActive ? 'Deactivate the rule before deleting it' : undefined}
                      onClick={() => void handleDelete(rule)}
                    >
                      <Trash2 className="size-4" /> Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
