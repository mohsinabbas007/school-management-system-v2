'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import {
  EXAM_STATUS_LABELS,
  EXAM_TYPE_LABELS,
  EXAM_TYPES,
  type ExamStatus,
  type ExamType,
  type PublicExam,
  type PublicStudent,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const STATUS_STYLES: Record<ExamStatus, string> = {
  DRAFT: 'bg-muted text-muted-foreground',
  OPEN: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200',
  LOCKED: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  PUBLISHED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200',
};

interface YearOption {
  id: string;
  name: string;
  isCurrent: boolean;
  terms: { id: string; name: string; sequence: number }[];
}

export default function ResultsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const isStudentOrParent = user?.role === 'STUDENT' || user?.role === 'PARENT';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const { confirm, dialog } = useConfirm();

  /** Phase 4 — row actions: only DRAFT exams can be deleted (marks are never hard-deleted). */
  async function handleDeleteExam(exam: PublicExam) {
    const ok = await confirm({
      title: `Delete exam “${exam.name}”?`,
      description: 'A draft exam has no marks yet. Once an exam is open, its marks are part of the academic record and it cannot be deleted.',
      confirmLabel: 'Delete exam',
      variant: 'destructive',
    });
    if (!ok) return;
    setNotice(null);
    try {
      await api.deleteExam(exam.id);
      setNotice({ kind: 'success', message: `Exam “${exam.name}” has been deleted.` });
      void load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the exam.',
      });
    }
  }

  const [exams, setExams] = useState<PublicExam[]>([]);
  const [years, setYears] = useState<YearOption[]>([]);
  const [yearFilter, setYearFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [myStudents, setMyStudents] = useState<PublicStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const [name, setName] = useState('');
  const [type, setType] = useState<ExamType>('MIDTERM');
  const [yearId, setYearId] = useState('');
  const [termId, setTermId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      if (isStudentOrParent) {
        const students = await api.listStudents({ pageSize: 50 });
        setMyStudents(students.data);
      } else {
        const [examList, yearList] = await Promise.all([
          api.listExams({
            academicYearId: yearFilter || undefined,
            status: (statusFilter || undefined) as ExamStatus | undefined,
          }),
          api.listPromotionYears(),
        ]);
        setExams(examList);
        setYears(yearList);
        if (!yearId) {
          const current = yearList.find((y) => y.isCurrent) ?? yearList[0];
          if (current) setYearId(current.id);
        }
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load results.',
      });
    } finally {
      setLoading(false);
    }
  }, [isStudentOrParent, yearFilter, statusFilter, yearId]);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedYear = years.find((y) => y.id === yearId);

  async function handleCreate() {
    if (!name.trim() || !yearId || !startDate || !endDate) {
      setNotice({ kind: 'error', message: 'Name, academic year, start date and end date are required.' });
      return;
    }
    if (endDate < startDate) {
      setNotice({ kind: 'error', message: 'End date must be on or after the start date.' });
      return;
    }
    setCreating(true);
    setNotice(null);
    try {
      const exam = await api.createExam({
        academicYearId: yearId,
        termId: termId || null,
        name: name.trim(),
        type,
        startDate,
        endDate,
      });
      router.push(`/results/exams/${exam.id}`);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not create the exam.',
      });
    } finally {
      setCreating(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading results" />
      </div>
    );
  }

  if (isStudentOrParent) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="My results"
          description="Results appear here once an exam is published. Choose a student to see their report cards."
        />
        {notice && (
          <Alert variant="destructive">
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        )}
        {myStudents.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-muted-foreground">
              No students found for this account.
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {myStudents.map((student) => (
              <Card key={student.id}>
                <CardHeader>
                  <CardTitle className="text-base">
                    {student.firstName} {student.lastName}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm text-muted-foreground">{student.admissionNo}</p>
                  <Link href={`/results/students/${student.id}`}>
                    <Button variant="outline" size="sm">
                      View results & report cards
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Results"
        description="Exams, mark entry, rankings and report cards. Marks can only be entered while an exam is open."
        actions={
          <Link href="/results/promotion">
            <Button variant="outline">Promotion</Button>
          </Link>
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'success' && <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Create an exam</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="exam-name">Name</Label>
                <Input
                  id="exam-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Mid-Term Examination"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="exam-type">Type</Label>
                <select
                  id="exam-type"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={type}
                  onChange={(e) => setType(e.target.value as ExamType)}
                >
                  {EXAM_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {EXAM_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="exam-year">Academic year</Label>
                <select
                  id="exam-year"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={yearId}
                  onChange={(e) => {
                    setYearId(e.target.value);
                    setTermId('');
                  }}
                >
                  {years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                      {y.isCurrent ? ' (current)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="exam-term">Term (optional)</Label>
                <select
                  id="exam-term"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={termId}
                  onChange={(e) => setTermId(e.target.value)}
                >
                  <option value="">No term (annual exam)</option>
                  {(selectedYear?.terms ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="exam-start">Start date</Label>
                <Input id="exam-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="exam-end">End date</Label>
                <Input id="exam-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </div>
            <Button onClick={() => void handleCreate()} disabled={creating}>
              {creating && <Loader2 className="size-4 animate-spin" />}
              Create exam
            </Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle className="text-base">Exams</CardTitle>
          <div className="flex flex-wrap gap-2">
            <select
              aria-label="Filter by academic year"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={yearFilter}
              onChange={(e) => setYearFilter(e.target.value)}
            >
              <option value="">All years</option>
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {y.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by status"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              {(['DRAFT', 'OPEN', 'LOCKED', 'PUBLISHED'] as ExamStatus[]).map((s) => (
                <option key={s} value={s}>
                  {EXAM_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
        </CardHeader>
        <CardContent>
          {exams.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No exams yet. Create one above to get started.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Exam</th>
                    <th className="py-2 pr-3 font-medium">Type</th>
                    <th className="py-2 pr-3 font-medium">Year</th>
                    <th className="py-2 pr-3 font-medium">Dates</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Subjects</th>
                    <th className="py-2 text-right font-medium print-hidden-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {exams.map((exam) => (
                    <tr key={exam.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/results/exams/${exam.id}`} className="font-medium text-primary hover:underline">
                          {exam.name}
                        </Link>
                        {exam.termName && (
                          <span className="block text-xs text-muted-foreground">{exam.termName}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3">{EXAM_TYPE_LABELS[exam.type]}</td>
                      <td className="py-2 pr-3">{exam.academicYearName}</td>
                      <td className="py-2 pr-3">
                        {exam.startDate} — {exam.endDate}
                      </td>
                      <td className="py-2 pr-3">
                        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', STATUS_STYLES[exam.status])}>
                          {EXAM_STATUS_LABELS[exam.status]}
                        </span>
                      </td>
                      <td className="py-2">{exam.subjects.map((s) => s.subjectCode).join(', ') || '—'}</td>
                      <td className="print-hidden-col py-2">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/results/exams/${exam.id}`}>View</Link>
                          </Button>
                          {canManage && exam.status === 'DRAFT' && (
                            <Button variant="ghost" size="sm" onClick={() => void handleDeleteExam(exam)}>
                              <Trash2 className="size-4" /> Delete
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
      {dialog}
    </div>
  );
}
