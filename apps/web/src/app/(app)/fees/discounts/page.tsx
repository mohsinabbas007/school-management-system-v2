'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import {
  DISCOUNT_TYPES,
  DISCOUNT_TYPE_LABELS,
  formatMoney,
  type DiscountType,
  type PublicDiscount,
  type PublicStudent,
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

function defaultValidity(): { from: string; to: string } {
  const now = new Date();
  const from = `${now.getFullYear()}-08-01`;
  const to = `${now.getFullYear() + 1}-06-30`;
  return { from, to };
}

export default function DiscountsPage() {
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [discounts, setDiscounts] = useState<PublicDiscount[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();
  const toast = useToast();

  const [showForm, setShowForm] = useState(false);
  const [studentSearch, setStudentSearch] = useState('');
  const [studentResults, setStudentResults] = useState<PublicStudent[]>([]);
  const [searching, setSearching] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<PublicStudent | null>(null);
  const [formType, setFormType] = useState<DiscountType>('PERCENT');
  const [formValue, setFormValue] = useState('');
  const [formReason, setFormReason] = useState('');
  const validity = defaultValidity();
  const [formFrom, setFormFrom] = useState(validity.from);
  const [formTo, setFormTo] = useState(validity.to);
  const [saving, setSaving] = useState(false);

  const loadDiscounts = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listDiscounts({ pageSize: 100 });
      setDiscounts(result.data);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load discounts.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDiscounts();
  }, [loadDiscounts]);

  async function handleStudentSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!studentSearch.trim()) return;
    setSearching(true);
    try {
      const result = await api.listStudents({ search: studentSearch.trim(), pageSize: 10 });
      setStudentResults(result.data);
      if (result.data.length === 0) {
        setNotice({ kind: 'error', message: 'No student matches that search.' });
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not search students.',
      });
    } finally {
      setSearching(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedStudent) {
      setNotice({ kind: 'error', message: 'Search for and select a student first.' });
      return;
    }
    const value =
      formType === 'PERCENT' ? parseInt(formValue, 10) : Math.round(parseFloat(formValue) * 100);
    if (!Number.isFinite(value) || value < 1) {
      setNotice({ kind: 'error', message: 'Enter a value of at least 1.' });
      return;
    }
    if (formType === 'PERCENT' && value > 100) {
      setNotice({ kind: 'error', message: 'A percentage discount cannot exceed 100.' });
      return;
    }
    if (!formReason.trim() || !formFrom || !formTo || formFrom > formTo) {
      setNotice({ kind: 'error', message: 'Enter a reason and a valid date range.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      await api.createDiscount({
        studentId: selectedStudent.id,
        type: formType,
        value,
        reason: formReason.trim(),
        validFrom: formFrom,
        validTo: formTo,
      });
      setNotice({ kind: 'success', message: 'Discount created. It applies to invoices generated while it is valid.' });
      setShowForm(false);
      setSelectedStudent(null);
      setStudentResults([]);
      setStudentSearch('');
      setFormValue('');
      setFormReason('');
      await loadDiscounts();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not create the discount.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(discount: PublicDiscount) {
    if (
      !(await confirm({
        title: `Delete the ${discount.reason} discount for ${discount.studentName}?`,
        description: 'Already-issued invoices keep their lines. This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    try {
      await api.deleteDiscount(discount.id);
      toast.success('Discount deleted. Already-issued invoices keep their lines.');
      await loadDiscounts();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the discount.',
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
          <h2 className="text-2xl font-semibold tracking-tight">Discounts &amp; scholarships</h2>
          <p className="text-muted-foreground">
            Per-student discounts, applied at invoice generation — before late fines are computed.
          </p>
        </div>
        <Button onClick={() => setShowForm((v) => !v)}>
          <Plus className="size-4" /> New discount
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
            <CardTitle>New discount</CardTitle>
            <CardDescription>
              Percentage discounts apply to the fee subtotal; fixed discounts subtract a set
              amount (never below zero).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="space-y-2">
                <Label>Student</Label>
                {selectedStudent ? (
                  <p className="text-sm">
                    {selectedStudent.firstName} {selectedStudent.lastName} ({selectedStudent.admissionNo}){' '}
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedStudent(null)}>
                      Change
                    </Button>
                  </p>
                ) : (
                  <>
                    <div className="flex gap-2">
                      <div className="relative min-w-52 flex-1">
                        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <Input
                          className="pl-9"
                          placeholder="Search by name or admission no…"
                          value={studentSearch}
                          onChange={(e) => setStudentSearch(e.target.value)}
                        />
                      </div>
                      <Button type="button" variant="secondary" disabled={searching} onClick={handleStudentSearch}>
                        {searching ? <Loader2 className="size-4 animate-spin" /> : 'Find'}
                      </Button>
                    </div>
                    {studentResults.length > 0 && (
                      <div className="overflow-x-auto rounded-md border">
                        <table className="w-full text-sm">
                          <tbody>
                            {studentResults.map((s) => (
                              <tr key={s.id} className="border-b last:border-0 hover:bg-muted/30">
                                <td className="px-4 py-2">{s.admissionNo}</td>
                                <td className="px-4 py-2 font-medium">
                                  {s.firstName} {s.lastName}
                                </td>
                                <td className="px-4 py-2 text-muted-foreground">
                                  {s.currentEnrollment
                                    ? `${s.currentEnrollment.className} ${s.currentEnrollment.sectionName}`
                                    : '—'}
                                </td>
                                <td className="px-4 py-2 text-right">
                                  <Button type="button" size="sm" onClick={() => setSelectedStudent(s)}>
                                    Select
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="flex flex-wrap gap-3">
                <div className="space-y-1">
                  <Label htmlFor="discount-type">Type</Label>
                  <select
                    id="discount-type"
                    className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as DiscountType)}
                  >
                    {DISCOUNT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {DISCOUNT_TYPE_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="discount-value">
                    Value {formType === 'PERCENT' ? '(%)' : `(${currency})`}
                  </Label>
                  <Input
                    id="discount-value"
                    type="number"
                    min="1"
                    max={formType === 'PERCENT' ? 100 : undefined}
                    step={formType === 'PERCENT' ? '1' : '0.01'}
                    placeholder={formType === 'PERCENT' ? '20' : '50.00'}
                    value={formValue}
                    onChange={(e) => setFormValue(e.target.value)}
                  />
                </div>
                <div className="min-w-56 flex-1 space-y-1">
                  <Label htmlFor="discount-reason">Reason</Label>
                  <Input
                    id="discount-reason"
                    placeholder="e.g. Merit scholarship"
                    value={formReason}
                    onChange={(e) => setFormReason(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="discount-from">Valid from</Label>
                  <Input
                    id="discount-from"
                    type="date"
                    value={formFrom}
                    onChange={(e) => setFormFrom(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="discount-to">Valid to</Label>
                  <Input
                    id="discount-to"
                    type="date"
                    value={formTo}
                    onChange={(e) => setFormTo(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex gap-2">
                <Button type="submit" disabled={saving}>
                  {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                  Create discount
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
          <CardTitle>Discounts</CardTitle>
          <CardDescription>Deleting a discount never changes an already-issued invoice.</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading discounts" />
            </div>
          ) : discounts.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed py-16 text-center">
              <p className="font-medium">No discounts yet</p>
              <p className="text-sm text-muted-foreground">Add a scholarship or fee waiver for a student.</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Value</th>
                    <th className="px-4 py-3 font-medium">Reason</th>
                    <th className="px-4 py-3 font-medium">Valid</th>
                    <th className="px-4 py-3 font-medium">Approved by</th>
                    <th className="px-4 py-3 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {discounts.map((d) => (
                    <tr key={d.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">
                        {d.studentName}
                        <div className="text-xs text-muted-foreground">{d.admissionNo}</div>
                      </td>
                      <td className="px-4 py-3">{DISCOUNT_TYPE_LABELS[d.type]}</td>
                      <td className="px-4 py-3">
                        {d.type === 'PERCENT' ? `${d.value}%` : formatMoney(d.value, currency)}
                      </td>
                      <td className="px-4 py-3">{d.reason}</td>
                      <td className="px-4 py-3">
                        {d.validFrom} → {d.validTo}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{d.approvedByName ?? '—'}</td>
                      <td className="px-4 py-3 text-right">
                        <Button variant="outline" size="sm" onClick={() => void handleDelete(d)}>
                          <Trash2 className="size-4" /> Delete
                        </Button>
                      </td>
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
