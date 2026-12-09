'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Loader2, MessageCircle } from 'lucide-react';
import {
  buildWaLink,
  formatMoney,
  reportWhatsAppMessage,
  type PublicInvoice,
  type PublicResult,
  type StudentAttendanceHistory,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { api, ApiClientError, type StudentDetail } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';

/**
 * Full student report (Phase 8): everything about one student in one
 * place — profile + guardians, results, attendance and fees — reachable
 * from the student profile via "Report". Privacy reuses the existing
 * scoped endpoints (teachers see only their own classes, parents only
 * their own children, students only themselves), so no access is widened.
 * Attendance covers the current month (the same range the profile page
 * shows); results and fees cover the academic year.
 */
export default function StudentReportPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-24" role="status">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading report" />
        </div>
      }
    >
      <StudentReportContent />
    </Suspense>
  );
}

function StudentReportContent() {
  const params = useParams<{ id: string }>();
  const studentId = params.id;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'PKR';
  const schoolName = settings?.schoolName ?? 'School';

  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [results, setResults] = useState<PublicResult[]>([]);
  const [attendance, setAttendance] = useState<StudentAttendanceHistory | null>(null);
  const [invoices, setInvoices] = useState<PublicInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const detail = await api.getStudent(studentId);
        if (cancelled) return;
        setStudent(detail);
        const yearId = detail.currentEnrollment?.academicYearId;
        const [resultList, invoiceList] = await Promise.all([
          api.getStudentResults(studentId),
          api.listInvoices({ studentId, academicYearId: yearId, pageSize: 100, sort: 'issueDate', order: 'asc' }),
        ]);
        if (cancelled) return;
        setResults(resultList);
        setInvoices(invoiceList.data);
        try {
          setAttendance(await api.getStudentAttendance(studentId));
        } catch {
          setAttendance(null);
        }
      } catch (err) {
        if (!cancelled) {
          setNotice(err instanceof ApiClientError ? err.message : 'Could not load the report.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading report" />
      </div>
    );
  }

  if (!student) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{notice ?? 'Student not found.'}</AlertDescription>
      </Alert>
    );
  }

  const primaryGuardian = student.guardians.find((g) => g.isPrimary) ?? student.guardians[0] ?? null;
  const waLink = buildWaLink(
    primaryGuardian?.whatsapp ?? primaryGuardian?.phone ?? null,
    reportWhatsAppMessage({
      schoolName,
      studentName: `${student.firstName} ${student.lastName}`,
      admissionNo: student.admissionNo,
      className: student.currentEnrollment?.className ?? '',
      sectionName: student.currentEnrollment?.sectionName ?? '',
      attendancePercent: attendance ? attendance.summary.percentage : null,
      outstandingMinor: invoices.reduce((sum, i) => sum + i.outstandingMinor, 0),
      currency,
    }),
  );
  const totalInvoiced = invoices.reduce((sum, i) => sum + i.totalMinor, 0);
  const totalPaid = invoices.reduce((sum, i) => sum + i.paidMinor, 0);
  const totalOutstanding = invoices.reduce((sum, i) => sum + i.outstandingMinor, 0);
  const isStaff = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'TEACHER';

  return (
    <div className="space-y-6">
      <PrintHeader
        title="Student Report"
        subtitle={`${student.firstName} ${student.lastName} · ${student.admissionNo}`}
      />
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/students/${student.id}`} className="text-sm text-primary hover:underline">
            ← Back to profile
          </Link>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">
            {student.firstName} {student.lastName}
          </h2>
          <p className="text-muted-foreground">
            {student.admissionNo}
            {student.currentEnrollment &&
              ` · ${student.currentEnrollment.className} ${student.currentEnrollment.sectionName}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {waLink && (
            <a href={waLink} target="_blank" rel="noreferrer">
              <Button variant="outline" size="sm">
                <MessageCircle className="size-4" /> Send via WhatsApp
              </Button>
            </a>
          )}
          <PrintButton label="Print report" />
        </div>
      </div>

      {notice && (
        <Alert variant="destructive" className="no-print">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {/* Profile */}
      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Admission No</dt>
              <dd className="font-medium">{student.admissionNo}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Status</dt>
              <dd className="font-medium">{student.status}</dd>
            </div>
            {student.currentEnrollment && (
              <>
                <div>
                  <dt className="text-muted-foreground">Class</dt>
                  <dd className="font-medium">
                    {student.currentEnrollment.className} {student.currentEnrollment.sectionName}
                    {student.currentEnrollment.rollNo !== null &&
                      ` · Roll No ${student.currentEnrollment.rollNo}`}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Academic year</dt>
                  <dd className="font-medium">{student.currentEnrollment.academicYearName}</dd>
                </div>
              </>
            )}
            {student.dateOfBirth && (
              <div>
                <dt className="text-muted-foreground">Date of birth</dt>
                <dd className="font-medium">{student.dateOfBirth}</dd>
              </div>
            )}
            {student.gender && (
              <div>
                <dt className="text-muted-foreground">Gender</dt>
                <dd className="font-medium">{student.gender}</dd>
              </div>
            )}
            {student.religion && (
              <div>
                <dt className="text-muted-foreground">Religion</dt>
                <dd className="font-medium">{student.religion}</dd>
              </div>
            )}
            {student.placeOfBirth && (
              <div>
                <dt className="text-muted-foreground">Place of birth</dt>
                <dd className="font-medium">{student.placeOfBirth}</dd>
              </div>
            )}
          </dl>
          {student.guardians.length > 0 && (
            <div className="mt-4 space-y-2">
              <h3 className="text-sm font-semibold">Guardians</h3>
              {student.guardians.map((g) => (
                <p key={g.id} className="text-sm">
                  <span className="font-medium">{g.name}</span>{' '}
                  <span className="text-muted-foreground">
                    · {g.relationship}
                    {g.isPrimary ? ' · Primary' : ''}
                    {g.canPickup ? ' · Allowed to pick up' : ''}
                    {g.phone ? ` · ${g.phone}` : ''}
                  </span>
                </p>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Results */}
      <Card>
        <CardHeader>
          <CardTitle>Results</CardTitle>
          <CardDescription>
            Published exam results for this student.{' '}
            <Link href={`/results/students/${student.id}/final`} className="text-primary hover:underline">
              View final result
            </Link>
          </CardDescription>
        </CardHeader>
        <CardContent>
          {results.length === 0 ? (
            <p className="text-sm text-muted-foreground">No published results yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Exam</th>
                    <th className="py-2 pr-3 font-medium">Obtained</th>
                    <th className="py-2 pr-3 font-medium">Max</th>
                    <th className="py-2 pr-3 font-medium">%</th>
                    <th className="py-2 font-medium">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r) => (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/results/students/${student.id}?examId=${r.examId}`} className="font-medium text-primary hover:underline">
                          {r.examName}
                        </Link>
                      </td>
                      <td className="py-2 pr-3">{r.totalObtained}</td>
                      <td className="py-2 pr-3">{r.totalMax}</td>
                      <td className="py-2 pr-3 font-semibold">{r.percent}%</td>
                      <td className="py-2 font-semibold">{r.grade}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Attendance */}
      <Card>
        <CardHeader>
          <CardTitle>Attendance</CardTitle>
          {attendance && (
            <CardDescription>
              {attendance.from} to {attendance.to} · {attendance.summary.workingDays} working days
            </CardDescription>
          )}
        </CardHeader>
        <CardContent>
          {!attendance ? (
            <p className="text-sm text-muted-foreground">No attendance recorded for this period.</p>
          ) : (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-muted-foreground">Present</dt>
                <dd className="font-medium">{attendance.summary.present}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Absent</dt>
                <dd className="font-medium">{attendance.summary.absent}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Late</dt>
                <dd className="font-medium">{attendance.summary.late}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Leave</dt>
                <dd className="font-medium">{attendance.summary.leave}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Unmarked</dt>
                <dd className="font-medium">{attendance.summary.unmarked}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Attendance</dt>
                <dd className="font-medium">{attendance.summary.percentage.toFixed(1)}%</dd>
              </div>
            </dl>
          )}
        </CardContent>
      </Card>

      {/* Fees */}
      <Card>
        <CardHeader>
          <CardTitle>Fees</CardTitle>
          <CardDescription>
            Invoiced {formatMoney(totalInvoiced, currency)} · Paid {formatMoney(totalPaid, currency)} ·
            Outstanding {formatMoney(totalOutstanding, currency)}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No invoices yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Invoice</th>
                    <th className="py-2 pr-3 font-medium">Period</th>
                    <th className="py-2 pr-3 font-medium">Total</th>
                    <th className="py-2 pr-3 font-medium">Paid</th>
                    <th className="py-2 pr-3 font-medium">Outstanding</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => (
                    <tr key={inv.id} className="border-b last:border-0">
                      <td className="py-2 pr-3 font-medium">{inv.invoiceNo}</td>
                      <td className="py-2 pr-3">{inv.periodLabel}</td>
                      <td className="py-2 pr-3">{formatMoney(inv.totalMinor, currency)}</td>
                      <td className="py-2 pr-3">{formatMoney(inv.paidMinor, currency)}</td>
                      <td className="py-2 pr-3 font-semibold">{formatMoney(inv.outstandingMinor, currency)}</td>
                      <td className="py-2">{inv.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {isStaff && (
            <p className="mt-4 text-sm">
              <Link href={`/students/${student.id}/fees`} className="text-primary hover:underline">
                Open fee account →
              </Link>
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
