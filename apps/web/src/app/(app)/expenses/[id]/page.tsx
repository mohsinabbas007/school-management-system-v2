'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Download, Loader2, Paperclip, Trash2, Upload } from 'lucide-react';
import {
  EXPENSE_STATUS_LABELS,
  formatMoney,
  PAYMENT_METHOD_LABELS,
  type PublicExpense,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { expenseStatusClasses } from '@/lib/expenses';
import { useSchoolName, useSettings } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function ExpenseDetailPage() {
  const params = useParams();
  const id = String(params.id);
  const { user } = useAuth();
  const { settings } = useSettings();
  const schoolName = useSchoolName();
  const currency = settings?.currency ?? 'USD';

  const canRecord = user?.role === 'SUPER_ADMIN' || user?.role === 'ACCOUNTANT';
  const canApprove = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const [expense, setExpense] = useState<PublicExpense | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [acting, setActing] = useState(false);
  const [reason, setReason] = useState('');
  const [showReject, setShowReject] = useState(false);
  const [showVoid, setShowVoid] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setExpense(await api.getExpense(id));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the expense.',
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(fn: () => Promise<PublicExpense>, success: string) {
    setActing(true);
    setNotice(null);
    try {
      const updated = await fn();
      setExpense(updated);
      setNotice({ kind: 'success', message: success });
      setShowReject(false);
      setShowVoid(false);
      setReason('');
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'That action failed.',
      });
    } finally {
      setActing(false);
    }
  }

  async function handleUpload(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    setNotice(null);
    try {
      const updated = await api.uploadExpenseReceipt(id, file);
      setExpense(updated);
      setNotice({ kind: 'success', message: `Receipt "${file.name}" attached.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not upload the receipt.',
      });
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function handleDownloadReceipt() {
    try {
      ApiClient.saveFile(await api.downloadExpenseReceipt(id));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not download the receipt.',
      });
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading expense" />
      </div>
    );
  }

  if (!expense) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>Expense not found.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {/* Paper header — only visible on the printout. */}
      <div className="print-only">
        <h1 className="text-xl font-bold">{schoolName}</h1>
        <p className="text-sm font-semibold">Expense record</p>
        <p className="text-sm">
          {expense.description} · {expense.expenseDate} · Printed {new Date().toLocaleDateString()}
        </p>
        <hr className="my-3 border-black" />
      </div>

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/expenses" className="text-sm text-accent hover:underline">
            ← Expenses
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">{expense.description}</h2>
          <p className="text-muted-foreground">
            {expense.categoryName} · {expense.expenseDate} · recorded by {expense.createdByName ?? '—'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', expenseStatusClasses(expense.status))}>
            {EXPENSE_STATUS_LABELS[expense.status]}
          </span>
          <PrintButton label="Print" />
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'} className="no-print">
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground">Amount</dt>
              <dd className="text-right font-semibold">{formatMoney(expense.amountMinor, currency)}</dd>
              <dt className="text-muted-foreground">Category</dt>
              <dd className="text-right">{expense.categoryName}</dd>
              <dt className="text-muted-foreground">Vendor</dt>
              <dd className="text-right">{expense.vendorName ?? '—'}</dd>
              <dt className="text-muted-foreground">Date</dt>
              <dd className="text-right">{expense.expenseDate}</dd>
              <dt className="text-muted-foreground">Payment method</dt>
              <dd className="text-right">{PAYMENT_METHOD_LABELS[expense.paymentMethod]}</dd>
              <dt className="text-muted-foreground">Approved by</dt>
              <dd className="text-right">
                {expense.approvedByName ?? '—'}
                {expense.approvedAt && (
                  <span className="block text-xs text-muted-foreground">
                    {new Date(expense.approvedAt).toLocaleDateString()}
                  </span>
                )}
              </dd>
              <dt className="text-muted-foreground">Paid</dt>
              <dd className="text-right">
                {expense.paidAt ? new Date(expense.paidAt).toLocaleDateString() : '—'}
                {expense.paidByName && (
                  <span className="block text-xs text-muted-foreground">{expense.paidByName}</span>
                )}
              </dd>
              {expense.rejectReason && (
                <>
                  <dt className="text-muted-foreground">Rejection reason</dt>
                  <dd className="text-right">{expense.rejectReason}</dd>
                </>
              )}
              {expense.voidReason && (
                <>
                  <dt className="text-muted-foreground">Void reason</dt>
                  <dd className="text-right">{expense.voidReason}</dd>
                </>
              )}
            </dl>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card className="no-print">
            <CardHeader>
              <CardTitle>Actions</CardTitle>
              <CardDescription>
                {expense.status === 'PENDING' &&
                  'An Admin approves or rejects this expense; the Accountant then marks it paid.'}
                {expense.status === 'APPROVED' && 'Approved — the Accountant can now mark it paid.'}
                {expense.status === 'PAID' && 'Paid in full.'}
                {expense.status === 'REJECTED' && 'Rejected — it never counts in reports.'}
                {expense.status === 'VOID' && 'Void — the record and its receipt are kept for history.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {expense.status === 'PENDING' && canApprove && (
                <>
                  <Button
                    disabled={acting}
                    onClick={() => void runAction(() => api.approveExpense(id), 'Expense approved.')}
                  >
                    Approve
                  </Button>
                  <Button variant="outline" disabled={acting} onClick={() => setShowReject((v) => !v)}>
                    Reject
                  </Button>
                </>
              )}
              {expense.status === 'APPROVED' && canRecord && (
                <Button
                  disabled={acting}
                  onClick={() => void runAction(() => api.markExpensePaid(id), 'Expense marked as paid.')}
                >
                  Mark as paid
                </Button>
              )}
              {expense.status !== 'VOID' && (
                <Button variant="destructive" disabled={acting} onClick={() => setShowVoid((v) => !v)}>
                  Void
                </Button>
              )}
            </CardContent>
            {showReject && expense.status === 'PENDING' && (
              <CardContent className="space-y-2 border-t pt-4">
                <Label htmlFor="reject-reason">Rejection reason</Label>
                <Input
                  id="reject-reason"
                  placeholder="e.g. Not in budget"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <Button
                  variant="destructive"
                  disabled={acting || !reason.trim()}
                  onClick={() => void runAction(() => api.rejectExpense(id, reason.trim()), 'Expense rejected.')}
                >
                  Confirm rejection
                </Button>
              </CardContent>
            )}
            {showVoid && expense.status !== 'VOID' && (
              <CardContent className="space-y-2 border-t pt-4">
                <Label htmlFor="void-reason">Void reason</Label>
                <Input
                  id="void-reason"
                  placeholder="e.g. Duplicate entry"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <Button
                  variant="destructive"
                  disabled={acting || !reason.trim()}
                  onClick={() => void runAction(() => api.voidExpense(id, reason.trim()), 'Expense voided.')}
                >
                  Confirm void
                </Button>
              </CardContent>
            )}
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Receipt</CardTitle>
              <CardDescription>
                JPG, PNG, WebP or PDF, max 10 MB. Removing a receipt only unlinks it — the file is kept.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {expense.receiptFileName ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Paperclip className="size-4 text-muted-foreground" />
                  <span className="font-medium">{expense.receiptFileName}</span>
                  <Button variant="outline" size="sm" onClick={() => void handleDownloadReceipt()}>
                    <Download className="size-4" /> Download
                  </Button>
                  {canRecord && expense.status !== 'VOID' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={uploading}
                      onClick={() =>
                        void (async () => {
                          setNotice(null);
                          try {
                            const updated = await api.deleteExpenseReceipt(id);
                            setExpense(updated);
                            setNotice({ kind: 'success', message: 'Receipt removed (file kept).' });
                          } catch (err) {
                            setNotice({
                              kind: 'error',
                              message: err instanceof ApiClientError ? err.message : 'Could not remove the receipt.',
                            });
                          }
                        })()
                      }
                    >
                      <Trash2 className="size-4" /> Remove
                    </Button>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No receipt attached yet.</p>
              )}
              {canRecord && expense.status !== 'VOID' && (
                <div className="no-print">
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,.pdf"
                    className="hidden"
                    onChange={(e) => void handleUpload(e.target.files?.[0])}
                  />
                  <Button variant="outline" size="sm" disabled={uploading} onClick={() => fileRef.current?.click()}>
                    {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                    {expense.receiptFileName ? 'Replace receipt' : 'Upload receipt'}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
