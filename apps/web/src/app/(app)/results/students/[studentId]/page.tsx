'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { Download, Loader2 } from 'lucide-react';
import { type PublicResult, type ReportCardData } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { ApiClient, api, ApiClientError, type StudentDetail } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function StudentReportCardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-24" role="status">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading report card" />
        </div>
      }
    >
      <StudentReportCardContent />
    </Suspense>
  );
}

function StudentReportCardContent() {
  const params = useParams<{ studentId: string }>();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const studentId = params.studentId;
  const isStaff = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'TEACHER';

  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [results, setResults] = useState<PublicResult[]>([]);
  const [examId, setExamId] = useState(searchParams.get('examId') ?? '');
  const [card, setCard] = useState<ReportCardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const [studentData, resultList] = await Promise.all([
        api.getStudent(studentId),
        api.getStudentResults(studentId),
      ]);
      setStudent(studentData);
      setResults(resultList);
      const firstResult = resultList[0];
      if (!examId && firstResult) setExamId(firstResult.examId);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load results.',
      });
    } finally {
      setLoading(false);
    }
  }, [studentId, examId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!examId) {
      setCard(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const data = await api.getReportCard(studentId, examId);
        if (!cancelled) setCard(data);
      } catch (err) {
        if (!cancelled) {
          setCard(null);
          setNotice({
            kind: 'error',
            message: err instanceof ApiClientError ? err.message : 'Could not load the report card.',
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [examId, studentId]);

  async function handleDownload() {
    if (!examId) return;
    setDownloading(true);
    setNotice(null);
    try {
      ApiClient.saveFile(await api.downloadReportCard(examId, studentId));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not download the report card.',
      });
    } finally {
      setDownloading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading report card" />
      </div>
    );
  }

  if (!student) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{notice?.message ?? 'Student not found.'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PrintHeader
        title="Report Card"
        subtitle={`${student.firstName} ${student.lastName} · ${student.admissionNo}`}
      />
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/results" className="text-sm text-primary hover:underline">
            ← All results
          </Link>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">
            {student.firstName} {student.lastName}
          </h2>
          <p className="text-muted-foreground">
            {student.admissionNo} • Report cards appear here once an exam is published.
          </p>
        </div>
        <div className="flex gap-2">
          <Link href={`/results/students/${studentId}/final`}>
            <Button variant="outline" size="sm">
              View final result
            </Button>
          </Link>
          <Button variant="outline" size="sm" onClick={() => void handleDownload()} disabled={!examId || downloading}>
            <Download className="size-4" />
            {downloading ? 'Downloading…' : 'Download PDF'}
          </Button>
          <PrintButton label="Print report card" />
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'} className="no-print">
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <div className="no-print space-y-1">
        <Label htmlFor="report-exam">Exam</Label>
        <select
          id="report-exam"
          className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={examId}
          onChange={(e) => setExamId(e.target.value)}
        >
          <option value="">Choose an exam</option>
          {results.map((r) => (
            <option key={r.examId} value={r.examId}>
              {r.examName} — {r.percent}% ({r.grade})
            </option>
          ))}
        </select>
      </div>

      {results.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            No published results yet for this student.
          </CardContent>
        </Card>
      ) : (
        card && (
          <Card>
            <CardContent className="space-y-6 pt-6">
              <div className="text-center">
                <h3 className="text-xl font-bold">{card.schoolName}</h3>
                <p className="text-lg font-semibold">REPORT CARD</p>
                <p className="text-sm text-muted-foreground">
                  {card.examName} — {card.academicYearName}
                  {card.termName ? ` (${card.termName})` : ''}
                </p>
              </div>

              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <p>
                  <span className="text-muted-foreground">Student: </span>
                  <span className="font-medium">
                    {card.student.firstName} {card.student.lastName} ({card.student.admissionNo})
                  </span>
                </p>
                <p>
                  <span className="text-muted-foreground">Class: </span>
                  <span className="font-medium">
                    {card.student.className} — {card.student.sectionName}
                    {card.student.rollNo !== null ? ` • Roll No: ${card.student.rollNo}` : ''}
                  </span>
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Subject</th>
                      <th className="py-2 pr-3 font-medium">Max</th>
                      <th className="py-2 pr-3 font-medium">Obtained</th>
                      <th className="py-2 pr-3 font-medium">%</th>
                      <th className="py-2 font-medium">Grade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {card.subjects.map((s) => (
                      <tr key={s.subjectId} className="border-b last:border-0">
                        <td className="py-2 pr-3">
                          {s.subjectName} ({s.subjectCode})
                          {s.isAbsent && <span className="text-muted-foreground"> — Absent</span>}
                        </td>
                        <td className="py-2 pr-3">{s.maxMarks}</td>
                        <td className="py-2 pr-3">{s.marksObtained ?? '—'}</td>
                        <td className="py-2 pr-3">{s.percent === null ? '—' : `${s.percent}%`}</td>
                        <td className="py-2 font-semibold">{s.grade ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <p>
                  <span className="text-muted-foreground">Total obtained: </span>
                  <span className="font-medium">
                    {card.totalObtained} / {card.totalMax}
                  </span>
                </p>
                <p>
                  <span className="text-muted-foreground">Overall percentage: </span>
                  <span className="font-semibold">{card.percent}%</span>
                </p>
                <p>
                  <span className="text-muted-foreground">Overall grade: </span>
                  <span className="font-semibold">{card.grade}</span>
                </p>
                {isStaff && card.positionInClass !== null && (
                  <p>
                    <span className="text-muted-foreground">Position in class: </span>
                    <span className="font-medium">
                      {card.positionInClass}
                      {card.classSize > 0 ? ` of ${card.classSize}` : ''}
                    </span>
                  </p>
                )}
                {isStaff && card.positionInSection !== null && (
                  <p>
                    <span className="text-muted-foreground">Position in section: </span>
                    <span className="font-medium">{card.positionInSection}</span>
                  </p>
                )}
              </div>

              {card.attendance && (
                <p className="text-sm">
                  <span className="text-muted-foreground">Attendance (this term): </span>
                  Working days {card.attendance.workingDays} • Present {card.attendance.present} • Absent{' '}
                  {card.attendance.absent} • Late {card.attendance.late} • Leave {card.attendance.leave}
                  {card.attendance.percent !== null ? ` • ${card.attendance.percent}%` : ''}
                </p>
              )}

              {card.previousTerm && (
                <div className="rounded-lg border bg-muted/40 p-3 text-sm">
                  <p className="font-semibold">Previous term — {card.previousTerm.termName}</p>
                  <p className="mt-1 text-muted-foreground">
                    {card.previousTerm.examName}: {card.previousTerm.totalObtained} /{' '}
                    {card.previousTerm.totalMax} • {card.previousTerm.percent}% • Grade{' '}
                    <span className="font-semibold text-foreground">{card.previousTerm.grade}</span>
                  </p>
                </div>
              )}

            </CardContent>
          </Card>
        )
      )}
    </div>
  );
}
