'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  History,
  Loader2,
  MessageCircle,
  Printer,
  Save,
  Wallet,
} from 'lucide-react';
import {
  INVOICE_STATUS_LABELS,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  buildWaLink,
  feeWhatsAppMessage,
  formatMoney,
  type PaymentMethod,
  type PublicFeeStructure,
  type PublicInvoice,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintHeader } from '@/components/ui/print-header';
import { ThreeCopyReceipt } from '@/components/fees/three-copy-receipt';
import { api, ApiClientError, type StudentDetail } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';
import { invoiceStatusClasses, componentsFromInvoice, componentsFromStructure } from '@/lib/fees';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;
type PrintTarget = 'history' | 'receipt' | null;

function currentMonthLabel(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function moneyInput(minor: number): string {
  return (minor / 100).toFixed(2);
}

function parseMoneyInput(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const minor = Math.round(parseFloat(trimmed) * 100);
  return Number.isFinite(minor) && minor >= 0 ? minor : null;
}

export default function StudentFeesPage() {
  const params = useParams();
  const id = params.id as string;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'PKR';

  const canManage =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [invoices, setInvoices] = useState<PublicInvoice[]>([]);
  const [yearId, setYearId] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const [month, setMonth] = useState(currentMonthLabel());
  const [classId, setClassId] = useState('');
  const [structures, setStructures] = useState<PublicFeeStructure[]>([]);
  const [classes, setClasses] = useState<{ id: string; name: string; sections: { id: string; name: string }[] }[]>([]);
  const [bank, setBank] = useState<{ bankName: string | null; accountTitle: string | null; bankIban: string | null }>({
    bankName: null,
    accountTitle: null,
    bankIban: null,
  });

  // Editable components for the selected month (major units, as typed).
  const [monthlyFee, setMonthlyFee] = useState('');
  const [admissionFee, setAdmissionFee] = useState('');
  const [booksFee, setBooksFee] = useState('');
  const [uniformFee, setUniformFee] = useState('');
  const [sportsFund, setSportsFund] = useState('');
  const [discount, setDiscount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [saving, setSaving] = useState(false);
  const [markingPaid, setMarkingPaid] = useState(false);
  const [printTarget, setPrintTarget] = useState<PrintTarget>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const detail = await api.getStudent(id);
      setStudent(detail);
      const year = detail.currentEnrollment?.academicYearId;
      setYearId((prev) => prev ?? year);
      const list = await api.listInvoices({
        studentId: id,
        academicYearId: yearId ?? year,
        pageSize: 100,
        sort: 'issueDate',
        order: 'asc',
      });
      setInvoices(list.data);
      if (canManage) {
        try {
          const row = (await api.getSettings()) as unknown as {
            bankName: string | null;
            accountTitle: string | null;
            bankIban: string | null;
          };
          setBank({ bankName: row.bankName, accountTitle: row.accountTitle, bankIban: row.bankIban });
        } catch {
          // Bank details are optional; the receipt simply omits the IBAN.
        }
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the fee account.',
      });
    } finally {
      setLoading(false);
    }
  }, [id, yearId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  // Classes (for Manual Class Change) + the current class's structure.
  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => setClasses([]));
  }, []);

  const currentEnrollment = student?.currentEnrollment ?? null;
  const effectiveClassId = classId || currentEnrollment?.classId || '';

  useEffect(() => {
    if (!effectiveClassId) {
      setStructures([]);
      return;
    }
    let cancelled = false;
    api
      .listFeeStructures({ classId: effectiveClassId })
      .then((rows) => {
        if (!cancelled) setStructures(rows);
      })
      .catch(() => {
        if (!cancelled) setStructures([]);
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveClassId]);

  const monthInvoice = useMemo(
    () => invoices.find((inv) => inv.periodLabel === month && inv.status !== 'VOID') ?? null,
    [invoices, month],
  );

  // Prefill the component editor whenever the month / invoice changes.
  useEffect(() => {
    const base = monthInvoice
      ? componentsFromInvoice(monthInvoice)
      : componentsFromStructure(structures[0]);
    setMonthlyFee(moneyInput(base.monthly));
    setAdmissionFee(moneyInput(base.admission));
    setBooksFee(moneyInput(base.books));
    setUniformFee(moneyInput(base.uniform));
    setSportsFund(moneyInput(base.sports));
    setDiscount(moneyInput(base.discount));
  }, [monthInvoice, structures, month]);

  // Print the chosen view, then clear the flag.
  useEffect(() => {
    if (!printTarget) return;
    const t = window.setTimeout(() => window.print(), 60);
    const clear = () => setPrintTarget(null);
    window.addEventListener('afterprint', clear);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('afterprint', clear);
    };
  }, [printTarget]);

  const openInvoices = invoices.filter((inv) => inv.status !== 'VOID');
  const outstandingTotal = openInvoices.reduce((sum, inv) => sum + inv.outstandingMinor, 0);
  const arrearsMinor = openInvoices
    .filter((inv) => inv.periodLabel < month)
    .reduce((sum, inv) => sum + inv.outstandingMinor, 0);
  const totalPaidMinor = openInvoices.reduce((sum, inv) => sum + inv.paidMinor, 0);
  const totalPendingMinor = outstandingTotal;

  const entered = useMemo(() => {
    const monthly = parseMoneyInput(monthlyFee) ?? 0;
    const admission = parseMoneyInput(admissionFee) ?? 0;
    const books = parseMoneyInput(booksFee) ?? 0;
    const uniform = parseMoneyInput(uniformFee) ?? 0;
    const sports = parseMoneyInput(sportsFund) ?? 0;
    const disc = parseMoneyInput(discount) ?? 0;
    const fines = monthInvoice ? componentsFromInvoice(monthInvoice).fines : 0;
    const totalFee = monthly + admission + books + uniform + sports + fines;
    return { monthly, admission, books, uniform, sports, disc, fines, totalFee, netPayable: totalFee - disc };
  }, [monthlyFee, admissionFee, booksFee, uniformFee, sportsFund, discount, monthInvoice]);

  const monthNetPayable = monthInvoice ? monthInvoice.totalMinor : entered.netPayable;

  const father = student?.guardians.find((g) => g.relationship === 'FATHER') ??
    student?.guardians.find((g) => g.isPrimary) ?? student?.guardians[0];
  const fatherNumber = father?.whatsapp?.trim() || father?.phone?.trim() || null;
  const whatsappLink = student
    ? buildWaLink(
        fatherNumber,
        feeWhatsAppMessage({
          schoolName: settings?.schoolName ?? 'Qaid E Azam Model School',
          studentName: `${student.firstName} ${student.lastName}`,
          admissionNo: student.admissionNo,
          periodLabel: month,
          netPayableMinor: monthNetPayable,
          outstandingMinor: outstandingTotal,
          currency,
        }),
      )
    : null;

  async function handleSave() {
    if (!student || !currentEnrollment) return;
    if (!canManage) return;
    setNotice(null);
    // The class change is a real enrolment transfer; it affects future
    // invoices, never the month's invoice that already exists.
    let effectiveInvoiceClassId = currentEnrollment.classId;
    setSaving(true);
    try {
      if (classId && classId !== currentEnrollment.classId) {
        const targetClass = classes.find((c) => c.id === classId);
        const firstSection = targetClass?.sections[0];
        if (!firstSection) throw new Error('The selected class has no sections.');
        await api.updateEnrollment(student.id, currentEnrollment.id, {
          classId,
          sectionId: firstSection.id,
        });
        effectiveInvoiceClassId = classId;
        setNotice({ kind: 'success', message: `Class changed to ${targetClass?.name ?? ''} — future invoices use the new class.` });
      }

      // Generate the month's invoice for this student when it does not
      // exist yet (per-student, idempotent — never the whole class).
      let invoice = monthInvoice;
      if (!invoice) {
        const generated = await api.generateInvoices({
          studentId: student.id,
          classId: effectiveInvoiceClassId,
          period: month,
        });
        const newId = generated.invoiceIds[0];
        if (!newId) {
          setNotice({
            kind: 'error',
            message: `No invoice could be generated for ${month} — the class has no monthly fee structure yet. Create one from Fees → Fee structures first.`,
          });
          setSaving(false);
          return;
        }
        invoice = await api.getInvoice(newId);
      }
      if (invoice.status === 'PAID' || invoice.status === 'VOID') {
        setNotice({ kind: 'error', message: `The ${month} invoice is ${invoice.status.toLowerCase()} — its charges can no longer be changed.` });
        setSaving(false);
        return;
      }

      // Apply each component's delta as an audited adjustment line.
      const current = componentsFromInvoice(invoice);
      const adjustments: { description: string; amountMinor: number }[] = [
        { description: 'Monthly fee adjustment', amountMinor: entered.monthly - current.monthly },
        { description: 'Admission Fee adjustment', amountMinor: entered.admission - current.admission },
        { description: 'Books Fee adjustment', amountMinor: entered.books - current.books },
        { description: 'Uniform Fee adjustment', amountMinor: entered.uniform - current.uniform },
        { description: 'Sports Fund adjustment', amountMinor: entered.sports - current.sports },
        // A bigger discount is a negative line; a smaller one is positive.
        { description: 'Discount adjustment', amountMinor: -(entered.disc - current.discount) },
      ].filter((a) => a.amountMinor !== 0);
      for (const adj of adjustments) {
        await api.addInvoiceItem(invoice.id, {
          description: adj.description,
          amountMinor: adj.amountMinor,
          sourceType: 'FEE',
        });
      }
      await load();
      setNotice({
        kind: 'success',
        message:
          adjustments.length === 0
            ? 'Saved — the month already matched the entered amounts.'
            : `Saved — ${adjustments.length} adjustment${adjustments.length === 1 ? '' : 's'} applied to the ${month} invoice.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save the changes.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleMarkAsPaid() {
    if (!monthInvoice || monthInvoice.outstandingMinor <= 0) return;
    setMarkingPaid(true);
    setNotice(null);
    try {
      const payment = await api.recordPayment({
        invoiceId: monthInvoice.id,
        amountMinor: monthInvoice.outstandingMinor,
        method: payMethod,
      });
      await load();
      setNotice({
        kind: 'success',
        message: `Payment of ${formatMoney(payment.amountMinor, currency)} recorded. Receipt ${payment.receipt?.receiptNo ?? ''}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not record the payment.',
      });
    } finally {
      setMarkingPaid(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading fee account" />
      </div>
    );
  }

  if (!student) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>Student not found.</AlertDescription>
      </Alert>
    );
  }

  const years = (student.enrollments ?? []).map((e) => ({ id: e.academicYearId, name: e.academicYearName }));
  const uniqueYears = years.filter((y, i) => years.findIndex((x) => x.id === y.id) === i);
  const historyRows = [...openInvoices].sort((a, b) => b.periodLabel.localeCompare(a.periodLabel));
  const monthInvoiceLocked = monthInvoice?.status === 'PAID' || monthInvoice?.status === 'VOID';
  const receiptData = monthInvoice
    ? {
        studentName: `${student.firstName} ${student.lastName}`,
        admissionNo: student.admissionNo,
        className: `${monthInvoice.className} ${monthInvoice.sectionName}`,
        fatherName: father?.name ?? null,
        invoiceNo: monthInvoice.invoiceNo,
        periodLabel: monthInvoice.periodLabel,
        date: new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        items: monthInvoice.items,
        netPayableMinor: monthInvoice.totalMinor,
        statusLabel: INVOICE_STATUS_LABELS[monthInvoice.status],
        outstandingMinor: monthInvoice.outstandingMinor,
        bankName: bank.bankName,
        accountTitle: bank.accountTitle,
        bankIban: bank.bankIban,
      }
    : null;

  return (
    <div className="space-y-6">
      {/* ── Print views (only one renders at a time) ─────────────────── */}
      {printTarget === 'history' && (
        <div className="print-only">
          <PrintHeader
            title="Fee History Report"
            subtitle={`${student.firstName} ${student.lastName} (${student.admissionNo}) · ${currentEnrollment ? `${currentEnrollment.className} ${currentEnrollment.sectionName}` : ''}`}
          />
          <div className="space-y-4 text-sm">
            <div>
              <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">Student Details</h3>
              <table className="w-full">
                <tbody>
                  {[
                    ['Student Name', `${student.firstName} ${student.lastName}`],
                    ['Student ID', student.admissionNo],
                    ['Class/Section', currentEnrollment ? `${currentEnrollment.className} (${currentEnrollment.sectionName})` : '—'],
                    ["Father's Name", father?.name ?? '—'],
                    ['Admission Date', student.admissionDate],
                    ['Report Year', uniqueYears.find((y) => y.id === yearId)?.name ?? currentEnrollment?.academicYearName ?? ''],
                  ].map(([label, value]) => (
                    <tr key={label}>
                      <td className="w-44 py-1 font-semibold">{label}</td>
                      <td className="py-1">{value}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">
                Fee Details {uniqueYears.find((y) => y.id === yearId)?.name ?? ''}
              </h3>
              <table className="w-full">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Class</th>
                    <th className="text-right">Monthly</th>
                    <th className="text-right">Payable</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {historyRows.map((inv) => {
                    const comp = componentsFromInvoice(inv);
                    return (
                      <tr key={inv.id}>
                        <td>{inv.periodLabel}</td>
                        <td>
                          {inv.className} {inv.sectionName}
                        </td>
                        <td className="text-right">{formatMoney(comp.monthly, currency)}</td>
                        <td className="text-right">{formatMoney(inv.totalMinor, currency)}</td>
                        <td>{INVOICE_STATUS_LABELS[inv.status]}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3} className="text-right font-bold">
                      Total Paid Amount:
                    </td>
                    <td className="text-right font-bold">{formatMoney(totalPaidMinor, currency)}</td>
                    <td />
                  </tr>
                  <tr>
                    <td colSpan={3} className="text-right font-bold">
                      Total Pending Amount:
                    </td>
                    <td className="text-right font-bold">{formatMoney(totalPendingMinor, currency)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
              <p className="mt-3 text-center text-xs text-muted-foreground">This is a comprehensive fee history report.</p>
              <p className="text-center text-xs text-muted-foreground">
                Generated on: {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              </p>
            </div>
          </div>
        </div>
      )}
      {printTarget === 'receipt' && receiptData && <ThreeCopyReceipt data={receiptData} />}

      {/* ── Screen ───────────────────────────────────────────────────── */}
      <div className="no-print space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link href={`/students/${student.id}`} className="text-sm text-accent hover:underline">
              ← {student.firstName} {student.lastName}
            </Link>
            <h2 className="text-[28px] leading-tight font-bold tracking-tight">Fee Account</h2>
            <p className="text-muted-foreground">
              {student.firstName} {student.lastName} ({student.admissionNo}) ·{' '}
              {currentEnrollment ? `${currentEnrollment.className} ${currentEnrollment.sectionName}` : 'Not enrolled'} ·{' '}
              {currentEnrollment?.academicYearName ?? ''}
            </p>
            {father && (
              <p className="mt-1 text-sm text-muted-foreground">
                {father.name} · {father.relationship === 'FATHER' ? 'Father' : father.relationship}
                {father.isPrimary ? ' [Primary]' : ''} · {father.phone ?? father.whatsapp ?? ''}
                {father.canPickup ? ' · Allowed to pick up' : ''}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {canManage && whatsappLink && (
              <a
                href={whatsappLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 items-center gap-2 rounded-md bg-emerald-600 px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700"
              >
                <MessageCircle className="size-4" /> Send via WhatsApp
              </a>
            )}
            <Button variant="outline" className="border-violet-600 text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950" onClick={() => setPrintTarget('history')}>
              <Printer className="size-4" /> Print Full History
            </Button>
            <Button
              variant="outline"
              className="border-violet-600 text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950"
              disabled={!monthInvoice}
              onClick={() => setPrintTarget('receipt')}
            >
              <Printer className="size-4" /> Print Receipt
            </Button>
            {canManage && (
              <Button onClick={() => void handleSave()} disabled={saving || monthInvoiceLocked}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} Save Changes
              </Button>
            )}
          </div>
        </div>

        {notice && (
          <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
            {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {/* ── Select Month ─────────────────────────────────────────── */}
          <Card className="min-w-0 overflow-hidden">
            <CardHeader className="border-b bg-muted/40 pb-4">
              <CardTitle className="flex items-center gap-2 text-base">
                <span className="flex size-8 items-center justify-center rounded-lg bg-blue-600/15 text-blue-700 dark:text-blue-300">
                  <CalendarDays className="size-4" />
                </span>
                Select Month
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="fee-month">Select Month</Label>
                  <Input
                    id="fee-month"
                    type="month"
                    value={month}
                    onChange={(e) => e.target.value && setMonth(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="fee-class">Manual Class Change</Label>
                  <select
                    id="fee-class"
                    className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                    value={effectiveClassId}
                    onChange={(e) => setClassId(e.target.value)}
                    disabled={!canManage}
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <p className="text-xs text-muted-foreground">
                    Changing the class moves the enrolment — it affects future invoices, never
                    the month&apos;s invoice that already exists.
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <MoneyField label="Monthly Fee" value={monthlyFee} onChange={setMonthlyFee} disabled={!canManage || monthInvoiceLocked} />
                <MoneyField label="Admission Fee" value={admissionFee} onChange={setAdmissionFee} disabled={!canManage || monthInvoiceLocked} />
                <MoneyField label="Books Fee" value={booksFee} onChange={setBooksFee} disabled={!canManage || monthInvoiceLocked} />
                <MoneyField label="Uniform Fee" value={uniformFee} onChange={setUniformFee} disabled={!canManage || monthInvoiceLocked} />
                <MoneyField label="Sports Fund" value={sportsFund} onChange={setSportsFund} disabled={!canManage || monthInvoiceLocked} />
                <div className="space-y-2">
                  <Label>Arrears</Label>
                  <Input value={formatMoney(arrearsMinor, currency)} disabled />
                  <p className="text-xs text-muted-foreground">Outstanding from earlier months — derived, not editable.</p>
                </div>
                <MoneyField label="Discount" value={discount} onChange={setDiscount} disabled={!canManage || monthInvoiceLocked} />
                {monthInvoice && (
                  <div className="space-y-2">
                    <Label>Payment method</Label>
                    <select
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
                )}
              </div>

              <div className="rounded-lg border bg-muted/40 p-4">
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Total Fee:</span>
                  <span className="font-semibold">{formatMoney(entered.totalFee, currency)}</span>
                </div>
                <div className="mt-1 flex justify-between text-sm">
                  <span className="text-muted-foreground">Net Payable ({month}):</span>
                  <span className="font-bold">{formatMoney(monthInvoice ? monthInvoice.totalMinor : entered.netPayable, currency)}</span>
                </div>
                <div className="mt-1 flex justify-between text-sm">
                  <span className="text-muted-foreground">Outstanding:</span>
                  <span className="font-semibold text-red-600 dark:text-red-400">{formatMoney(outstandingTotal, currency)}</span>
                </div>
                {monthInvoice && (
                  <div className="mt-1 flex justify-between text-sm">
                    <span className="text-muted-foreground">Invoice:</span>
                    <Link href={`/fees/${monthInvoice.id}`} className="text-accent hover:underline">
                      {monthInvoice.invoiceNo} · {INVOICE_STATUS_LABELS[monthInvoice.status]}
                    </Link>
                  </div>
                )}
                {!monthInvoice && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    No invoice exists for {month} yet — Save Changes generates it for this student.
                  </p>
                )}
              </div>

              {canManage && monthInvoice && monthInvoice.outstandingMinor > 0 && (
                <Button
                  className="w-full bg-emerald-600 hover:bg-emerald-700"
                  disabled={markingPaid}
                  onClick={() => void handleMarkAsPaid()}
                >
                  {markingPaid ? <Loader2 className="size-4 animate-spin" /> : <Wallet className="size-4" />}
                  Mark as Paid — {formatMoney(monthInvoice.outstandingMinor, currency)}
                </Button>
              )}
              {canManage && monthInvoice && monthInvoice.outstandingMinor <= 0 && (
                <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="size-4" /> Paid in full for {month}.
                </p>
              )}
            </CardContent>
          </Card>

          {/* ── Full Fee History ─────────────────────────────────────── */}
          <Card className="min-w-0 overflow-hidden">
            <CardHeader className="border-b bg-muted/40 pb-4">
              <CardTitle className="flex items-center gap-2 text-base">
                <span className="flex size-8 items-center justify-center rounded-lg bg-blue-600/15 text-blue-700 dark:text-blue-300">
                  <History className="size-4" />
                </span>
                Full Fee History
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 pt-5">
              <div className="space-y-2">
                <Label htmlFor="fee-year">Select Year</Label>
                <select
                  id="fee-year"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={yearId ?? ''}
                  onChange={(e) => {
                    setYearId(e.target.value || undefined);
                  }}
                >
                  {uniqueYears.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="max-h-96 overflow-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0">
                    <tr className="border-b bg-muted/50 text-left">
                      <th className="px-4 py-3 font-medium">Month</th>
                      <th className="px-4 py-3 text-right font-medium">Payable Amount</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRows.length === 0 && (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">
                          No invoices for this year yet.
                        </td>
                      </tr>
                    )}
                    {historyRows.map((inv) => (
                      <tr
                        key={inv.id}
                        className={cn(
                          'cursor-pointer border-b last:border-0 hover:bg-accent/5',
                          inv.periodLabel === month && 'bg-accent/10',
                        )}
                        onClick={() => setMonth(inv.periodLabel)}
                      >
                        <td className="px-4 py-3 font-medium">{inv.periodLabel}</td>
                        <td className="px-4 py-3 text-right text-accent">{formatMoney(inv.totalMinor, currency)}</td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                              invoiceStatusClasses(inv.status),
                            )}
                          >
                            {INVOICE_STATUS_LABELS[inv.status]}
                            {inv.daysOverdue > 0 && inv.status !== 'PAID' && inv.status !== 'VOID'
                              ? ` · ${inv.daysOverdue}d overdue`
                              : ''}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <dl className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Total Paid</dt>
                  <dd className="font-medium">{formatMoney(totalPaidMinor, currency)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Total Pending</dt>
                  <dd className="font-semibold">{formatMoney(totalPendingMinor, currency)}</dd>
                </div>
              </dl>
              <p className="text-xs text-muted-foreground">Click a month to load it in the Select Month panel.</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function MoneyField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Input type="number" min="0" step="0.01" value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
    </div>
  );
}
