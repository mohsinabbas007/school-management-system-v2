'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Download, Loader2, MessageCircle } from 'lucide-react';
import {
  buildWaLink,
  feeReminderWhatsAppMessage,
  formatMoney,
  PAYMENT_METHOD_LABELS,
  type CollectionReport,
  type DefaulterRow,
  type Paginated,
  type PublicClass,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';

type Notice = { kind: 'success' | 'error'; message: string } | null;

function firstDayOfMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function CollectionReportsPage() {
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';

  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [from, setFrom] = useState(firstDayOfMonth());
  const [to, setTo] = useState(todayStr());
  const [classFilter, setClassFilter] = useState('');
  const [report, setReport] = useState<CollectionReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const [defaulters, setDefaulters] = useState<DefaulterRow[]>([]);
  const [defaulterTotal, setDefaulterTotal] = useState(0);
  const [defaulterSort, setDefaulterSort] = useState<'amount' | 'daysOverdue'>('amount');
  const [loadingDefaulters, setLoadingDefaulters] = useState(true);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      setReport(
        await api.getCollectionReport({
          from: from || undefined,
          to: to || undefined,
          classId: classFilter || undefined,
        }),
      );
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the collection report.',
      });
    } finally {
      setLoading(false);
    }
  }, [from, to, classFilter]);

  const loadDefaulters = useCallback(async () => {
    setLoadingDefaulters(true);
    try {
      const result: Paginated<DefaulterRow> = await api.listDefaulters({
        pageSize: 100,
        classId: classFilter || undefined,
        sort: defaulterSort,
      });
      setDefaulters(result.data);
      setDefaulterTotal(result.meta.total);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the defaulter list.',
      });
    } finally {
      setLoadingDefaulters(false);
    }
  }, [classFilter, defaulterSort]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useEffect(() => {
    void loadDefaulters();
  }, [loadDefaulters]);

  async function handleExport(format: 'xlsx' | 'csv') {
    setExporting(true);
    try {
      ApiClient.saveFile(
        await api.downloadCollectionReport({
          from: from || undefined,
          to: to || undefined,
          classId: classFilter || undefined,
          format,
        }),
      );
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not export the report.',
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Paper header — only visible on the printout. */}
      <PrintHeader title="Fee collection report" subtitle={`${from} to ${to}`} />

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/fees" className="text-sm text-accent hover:underline">
            ← Invoices
          </Link>
          <h2 className="text-2xl font-semibold tracking-tight">Fee collection &amp; defaulters</h2>
          <p className="text-muted-foreground">
            Collected in the selected window; outstanding and overdue are as of today.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintButton label="Print report" />
          <Button variant="outline" disabled={!report || exporting} onClick={() => void handleExport('xlsx')}>
            {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
            Excel
          </Button>
          <Button variant="outline" disabled={!report || exporting} onClick={() => void handleExport('csv')}>
            CSV
          </Button>
        </div>
      </div>

      {notice && (
        <Alert variant="destructive" className="no-print">
          <AlertTriangle className="size-4" />
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card className="no-print">
        <CardContent className="flex flex-wrap items-end gap-3 pt-6">
          <div className="space-y-1">
            <Label htmlFor="report-from">From</Label>
            <Input id="report-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-to">To</Label>
            <Input id="report-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-class">Class</Label>
            <select
              id="report-class"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
            >
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="flex items-center justify-center py-16" role="status">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading report" />
        </div>
      ) : report ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Collected', value: report.totals.collectedMinor },
              { label: 'Outstanding', value: report.totals.outstandingMinor },
              { label: 'Overdue', value: report.totals.overdueMinor },
              { label: 'Defaulters', value: null as number | null, text: String(report.totals.defaulterCount) },
            ].map((card) => (
              <Card key={card.label}>
                <CardHeader className="pb-2">
                  <CardDescription>{card.label}</CardDescription>
                  <CardTitle className="text-2xl">
                    {card.value !== null ? formatMoney(card.value, currency) : card.text}
                  </CardTitle>
                </CardHeader>
              </Card>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {report.totals.invoiceCount} invoice{report.totals.invoiceCount === 1 ? '' : 's'} ·{' '}
            {report.totals.paidInvoiceCount} fully paid · {report.from} to {report.to}
          </p>

          <Card>
            <CardHeader>
              <CardTitle>By class</CardTitle>
            </CardHeader>
            <CardContent>
              {report.byClass.length === 0 ? (
                <p className="text-sm text-muted-foreground">No invoices in scope.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50 text-left">
                        <th className="px-4 py-3 font-medium">Class</th>
                        <th className="px-4 py-3 font-medium text-right">Collected</th>
                        <th className="px-4 py-3 font-medium text-right">Outstanding</th>
                        <th className="px-4 py-3 font-medium text-right">Overdue</th>
                        <th className="px-4 py-3 font-medium text-right">Invoices</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byClass.map((c) => (
                        <tr key={c.classId} className="border-b last:border-0">
                          <td className="px-4 py-3 font-medium">{c.className}</td>
                          <td className="px-4 py-3 text-right">{formatMoney(c.collectedMinor, currency)}</td>
                          <td className="px-4 py-3 text-right">{formatMoney(c.outstandingMinor, currency)}</td>
                          <td className="px-4 py-3 text-right">{formatMoney(c.overdueMinor, currency)}</td>
                          <td className="px-4 py-3 text-right">{c.invoiceCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>By payment method</CardTitle>
              </CardHeader>
              <CardContent>
                {report.byMethod.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No payments in the selected window.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50 text-left">
                          <th className="px-4 py-3 font-medium">Method</th>
                          <th className="px-4 py-3 font-medium text-right">Collected</th>
                          <th className="px-4 py-3 font-medium text-right">Payments</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.byMethod.map((m) => (
                          <tr key={m.method} className="border-b last:border-0">
                            <td className="px-4 py-3 font-medium">{PAYMENT_METHOD_LABELS[m.method]}</td>
                            <td className="px-4 py-3 text-right">{formatMoney(m.collectedMinor, currency)}</td>
                            <td className="px-4 py-3 text-right">{m.paymentCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>By month</CardTitle>
              </CardHeader>
              <CardContent>
                {report.byMonth.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No payments in the selected window.</p>
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50 text-left">
                          <th className="px-4 py-3 font-medium">Month</th>
                          <th className="px-4 py-3 font-medium text-right">Collected</th>
                          <th className="px-4 py-3 font-medium text-right">Payments</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.byMonth.map((m) => (
                          <tr key={m.month} className="border-b last:border-0">
                            <td className="px-4 py-3 font-medium">{m.month}</td>
                            <td className="px-4 py-3 text-right">{formatMoney(m.collectedMinor, currency)}</td>
                            <td className="px-4 py-3 text-right">{m.paymentCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Defaulter list</CardTitle>
              <CardDescription>
                {defaulterTotal} student{defaulterTotal === 1 ? '' : 's'} with overdue outstanding
                balances.
              </CardDescription>
            </div>
            <div className="no-print flex items-center gap-2">
              <Label htmlFor="defaulter-sort">Sort by</Label>
              <select
                id="defaulter-sort"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={defaulterSort}
                onChange={(e) => setDefaulterSort(e.target.value as 'amount' | 'daysOverdue')}
              >
                <option value="amount">Amount overdue</option>
                <option value="daysOverdue">Days overdue</option>
              </select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loadingDefaulters ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading defaulters" />
            </div>
          ) : defaulters.length === 0 ? (
            <p className="text-sm text-muted-foreground">No defaulters — every invoice is paid or not yet due.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Student</th>
                    <th className="px-4 py-3 font-medium">Class</th>
                    <th className="px-4 py-3 font-medium text-right">Overdue invoices</th>
                    <th className="px-4 py-3 font-medium text-right">Overdue amount</th>
                    <th className="px-4 py-3 font-medium text-right">Total outstanding</th>
                    <th className="px-4 py-3 font-medium text-right">Days overdue</th>
                    <th className="print-hidden-col px-4 py-3 font-medium">Remind</th>
                  </tr>
                </thead>
                <tbody>
                  {defaulters.map((d) => (
                    <tr key={d.studentId} className="border-b last:border-0">
                      <td className="px-4 py-3 font-medium">
                        {d.firstName} {d.lastName}
                        <div className="text-xs text-muted-foreground">{d.admissionNo}</div>
                      </td>
                      <td className="px-4 py-3">
                        {d.className} {d.sectionName}
                      </td>
                      <td className="px-4 py-3 text-right">{d.invoiceCount}</td>
                      <td className="px-4 py-3 text-right font-medium">{formatMoney(d.overdueMinor, currency)}</td>
                      <td className="px-4 py-3 text-right">{formatMoney(d.totalOutstandingMinor, currency)}</td>
                      <td className="px-4 py-3 text-right">{d.daysOverdue}</td>
                      <td className="print-hidden-col px-4 py-3">
                        {(() => {
                          const link = buildWaLink(
                            d.guardianWhatsapp,
                            feeReminderWhatsAppMessage({
                              schoolName: settings?.schoolName ?? 'School',
                              studentName: `${d.firstName} ${d.lastName}`,
                              admissionNo: d.admissionNo,
                              overdueMinor: d.overdueMinor,
                              daysOverdue: d.daysOverdue,
                              currency,
                            }),
                          );
                          return link ? (
                            <a
                              href={link}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-sm font-medium text-green-700 hover:underline dark:text-green-400"
                            >
                              <MessageCircle className="size-4" /> WhatsApp
                            </a>
                          ) : (
                            <span className="text-xs text-muted-foreground">No number</span>
                          );
                        })()}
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
