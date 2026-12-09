'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Download, Loader2 } from 'lucide-react';
import {
  ATTENDANCE_STATUS_CODES,
  type MonthlyReport,
  type PublicClass,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useSchoolName } from '@/lib/settings-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export default function MonthlyReportPage() {
  const schoolName = useSchoolName();
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [month, setMonth] = useState(currentMonth());
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const selectedClass = classes.find((c) => c.id === classId);
  const sections = selectedClass?.sections ?? [];
  const selectedSection = sections.find((s) => s.id === sectionId);
  const [year, monthNum] = month.split('-').map(Number);
  const totalDays = year && monthNum ? daysInMonth(year, monthNum) : 0;
  const workingSet = new Set(report?.workingDays ?? []);

  useEffect(() => {
    api
      .listClasses()
      .then(setClasses)
      .catch((err: unknown) => {
        setNotice({
          kind: 'error',
          message: err instanceof ApiClientError ? err.message : 'Could not load classes.',
        });
      });
  }, []);

  const loadReport = useCallback(async () => {
    if (!classId || !sectionId || !year || !monthNum) {
      setReport(null);
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      setReport(await api.getMonthlyReport({ classId, sectionId, year, month: monthNum }));
    } catch (err) {
      setReport(null);
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the report.',
      });
    } finally {
      setLoading(false);
    }
  }, [classId, sectionId, year, monthNum]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function handleExport(format: 'xlsx' | 'csv') {
    if (!classId || !sectionId || !year || !monthNum) return;
    setExporting(true);
    try {
      const file = await api.downloadMonthlyReport({
        classId,
        sectionId,
        year,
        month: monthNum,
        format,
      });
      ApiClient.saveFile(file);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not export the report.',
      });
    } finally {
      setExporting(false);
    }
  }

  const monthLabel = year && monthNum
    ? new Date(year, monthNum - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
    : '';

  return (
    <div className="space-y-6">
      {/* Paper header — only visible on the printout. */}
      <div className="print-only">
        <h1 className="text-xl font-bold">{schoolName}</h1>
        <p className="text-sm font-semibold">Monthly Attendance Report</p>
        <p className="text-sm">
          {selectedClass?.name ?? ''} {selectedSection?.name ?? ''} · {monthLabel} · Printed{' '}
          {new Date().toLocaleDateString()}
        </p>
        <hr className="my-3 border-black" />
      </div>

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Monthly attendance report</h2>
          <p className="text-muted-foreground">
            Per-student grid for the month, with totals and percentages.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintButton label="Print report" />
          <Button
            variant="outline"
            disabled={!report || exporting}
            onClick={() => void handleExport('xlsx')}
          >
            <Download className="size-4" /> Excel
          </Button>
          <Button
            variant="outline"
            disabled={!report || exporting}
            onClick={() => void handleExport('csv')}
          >
            <Download className="size-4" /> CSV
          </Button>
          <Link href="/attendance">
            <Button variant="outline">Mark attendance</Button>
          </Link>
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'} className="no-print">
          <AlertTriangle className="size-4" />
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card className="print-card">
        <CardHeader className="no-print">
          <CardTitle>Report</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="no-print grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="class">Class</Label>
              <select
                id="class"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={classId}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setSectionId('');
                }}
              >
                <option value="">Select a class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="section">Section</Label>
              <select
                id="section"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                disabled={!selectedClass}
              >
                <option value="">Select a section</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="month">Month</Label>
              <Input id="month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
            </div>
          </div>

          {loading && (
            <div className="flex items-center justify-center py-8" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading report" />
            </div>
          )}

          {!loading && report && (
            <>
              <p className="text-sm text-muted-foreground">
                {selectedClass?.name} {selectedSection?.name} · {monthLabel} ·{' '}
                {report.workingDays.length} working days · P = Present, A = Absent, L = Late,
                Lv = Leave
              </p>
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left">
                      <th className="sticky left-0 bg-muted/50 px-4 py-2 font-medium">Student</th>
                      {Array.from({ length: totalDays }, (_, i) => {
                        const day = i + 1;
                        const ds = `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                        const working = workingSet.has(ds);
                        return (
                          <th
                            key={day}
                            className={cn(
                              'min-w-8 px-1 py-2 text-center font-medium',
                              !working && 'bg-muted/30 text-muted-foreground',
                            )}
                            title={working ? 'Working day' : 'Non-working day'}
                          >
                            {day}
                          </th>
                        );
                      })}
                      <th className="px-2 py-2 text-center font-medium">P</th>
                      <th className="px-2 py-2 text-center font-medium">A</th>
                      <th className="px-2 py-2 text-center font-medium">L</th>
                      <th className="px-2 py-2 text-center font-medium">Lv</th>
                      <th className="px-4 py-2 text-right font-medium">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.students.map((s) => (
                      <tr key={s.studentId} className="border-b last:border-0">
                        <td className="sticky left-0 bg-background px-4 py-2">
                          <span className="font-medium">
                            {s.firstName} {s.lastName}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            {s.admissionNo}
                            {s.rollNo != null ? ` · Roll ${s.rollNo}` : ''}
                          </span>
                        </td>
                        {Array.from({ length: totalDays }, (_, i) => {
                          const day = i + 1;
                          const ds = `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                          const status = s.days[ds];
                          const working = workingSet.has(ds);
                          return (
                            <td
                              key={day}
                              className={cn(
                                'px-1 py-2 text-center',
                                !working && 'bg-muted/30 text-muted-foreground',
                                status === 'ABSENT' && 'font-semibold text-red-600',
                                status === 'LATE' && 'font-semibold text-amber-600',
                              )}
                            >
                              {status ? ATTENDANCE_STATUS_CODES[status] : ''}
                            </td>
                          );
                        })}
                        <td className="px-2 py-2 text-center">{s.present}</td>
                        <td className="px-2 py-2 text-center">{s.absent}</td>
                        <td className="px-2 py-2 text-center">{s.late}</td>
                        <td className="px-2 py-2 text-center">{s.leave}</td>
                        <td className="px-4 py-2 text-right font-medium">{s.percentage.toFixed(1)}%</td>
                      </tr>
                    ))}
                    {report.students.length === 0 && (
                      <tr>
                        <td colSpan={totalDays + 6} className="px-4 py-8 text-center text-muted-foreground">
                          No students are enrolled in this class/section.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {!loading && !report && classId && sectionId && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Could not load the report for this class and month.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
