'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import { type MarkGridRow, type PublicClass, type PublicExam } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function MarkEntryPage() {
  const params = useParams<{ id: string }>();
  const examId = params.id;

  const [exam, setExam] = useState<PublicExam | null>(null);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [rows, setRows] = useState<MarkGridRow[]>([]);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [absent, setAbsent] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const selectedClass = classes.find((c) => c.id === classId);
  const sections = selectedClass?.sections ?? [];
  const maxMarks = exam?.subjects.find((s) => s.subjectId === subjectId)?.maxMarks ?? 100;

  const loadExam = useCallback(async () => {
    try {
      const [examData, classList] = await Promise.all([api.getExam(examId), api.listClasses()]);
      setExam(examData);
      setClasses(classList);
      const firstSubject = examData.subjects[0];
      if (firstSubject) setSubjectId(firstSubject.subjectId);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the exam.',
      });
    } finally {
      setLoading(false);
    }
  }, [examId]);

  useEffect(() => {
    void loadExam();
  }, [loadExam]);

  const loadGrid = useCallback(async () => {
    if (!classId || !subjectId) {
      setRows([]);
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      const grid = await api.getMarkGrid(examId, {
        classId,
        subjectId,
        sectionId: sectionId || undefined,
      });
      setRows(grid.rows);
      const nextMarks: Record<string, string> = {};
      const nextAbsent: Record<string, boolean> = {};
      for (const row of grid.rows) {
        nextMarks[row.enrollmentId] =
          row.mark?.marksObtained === null || row.mark?.marksObtained === undefined
            ? ''
            : String(row.mark.marksObtained);
        nextAbsent[row.enrollmentId] = row.mark?.isAbsent ?? false;
      }
      setMarks(nextMarks);
      setAbsent(nextAbsent);
      setRowErrors({});
      setReason('');
    } catch (err) {
      setRows([]);
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the roster.',
      });
    } finally {
      setLoading(false);
    }
  }, [examId, classId, sectionId, subjectId]);

  useEffect(() => {
    void loadGrid();
  }, [loadGrid]);

  /** Rows whose existing mark would change — those need a reason. */
  const changedExisting = rows.filter((row) => {
    if (!row.mark) return false;
    const value = marks[row.enrollmentId] ?? '';
    const isAbsent = absent[row.enrollmentId] ?? false;
    return value !== String(row.mark.marksObtained) || isAbsent !== row.mark.isAbsent;
  });
  const needsReason = changedExisting.length > 0;

  async function handleSave() {
    if (!exam || exam.status !== 'OPEN') {
      setNotice({ kind: 'error', message: 'Marks can only be entered while the exam is open.' });
      return;
    }
    if (needsReason && reason.trim().length < 3) {
      setNotice({
        kind: 'error',
        message: 'You changed marks that were already entered — a reason is required for corrections.',
      });
      return;
    }
    const entries: { enrollmentId: string; marksObtained: number; isAbsent: boolean }[] = [];
    const corrections: { markId: string; enrollmentId: string; marksObtained: number; isAbsent: boolean }[] = [];
    const errors: Record<string, string> = {};
    for (const row of rows) {
      const raw = (marks[row.enrollmentId] ?? '').trim();
      if (raw === '') continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > maxMarks) {
        errors[row.enrollmentId] = `Enter a number from 0 to ${maxMarks}.`;
        continue;
      }
      const isAbsent = absent[row.enrollmentId] ?? false;
      if (isAbsent && value !== 0) {
        errors[row.enrollmentId] = 'An absent student must have 0 marks.';
        continue;
      }
      if (row.mark && (value !== row.mark.marksObtained || isAbsent !== row.mark.isAbsent)) {
        corrections.push({ markId: row.mark.id!, enrollmentId: row.enrollmentId, marksObtained: value, isAbsent });
      } else if (!row.mark) {
        entries.push({ enrollmentId: row.enrollmentId, marksObtained: value, isAbsent });
      }
    }
    if (Object.keys(errors).length > 0) {
      setRowErrors(errors);
      setNotice({ kind: 'error', message: 'Fix the highlighted rows before saving.' });
      return;
    }
    if (entries.length === 0 && corrections.length === 0) {
      setNotice({ kind: 'error', message: 'Enter at least one mark before saving.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    setRowErrors({});
    try {
      let created = 0;
      let updated = 0;
      const serverErrors: Record<string, string> = {};
      if (entries.length > 0) {
        const result = await api.saveMarksBulk(examId, { classId, subjectId, entries });
        created = result.created;
        updated = result.updated;
        for (const e of result.errors) serverErrors[e.enrollmentId] = e.message;
      }
      for (const correction of corrections) {
        try {
          await api.correctMark(correction.markId, {
            marksObtained: correction.marksObtained,
            isAbsent: correction.isAbsent,
            reason: reason.trim(),
          });
          updated += 1;
        } catch (err) {
          serverErrors[correction.enrollmentId] =
            err instanceof ApiClientError ? err.message : 'Could not save this correction.';
        }
      }
      if (Object.keys(serverErrors).length > 0) {
        setRowErrors(serverErrors);
        setNotice({ kind: 'error', message: 'Some rows could not be saved — see the highlighted rows.' });
      } else {
        setNotice({
          kind: 'success',
          message: `Saved: ${created} new, ${updated} updated.`,
        });
      }
      await loadGrid();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save marks.',
      });
    } finally {
      setSaving(false);
    }
  }

  function markAllAbsent(value: boolean) {
    const next: Record<string, boolean> = {};
    for (const row of rows) next[row.enrollmentId] = value;
    setAbsent(next);
    if (value) {
      const nextMarks: Record<string, string> = {};
      for (const row of rows) nextMarks[row.enrollmentId] = '0';
      setMarks(nextMarks);
    }
  }

  if (loading && !exam) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading exam" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/results/exams/${examId}`} className="text-sm text-primary hover:underline">
          ← Back to {exam?.name ?? 'exam'}
        </Link>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">Mark entry</h2>
        <p className="text-muted-foreground">
          {exam?.name} — enter marks per class and subject. Changing a mark that is already entered is a
          correction and needs a reason (it is audit-logged).
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'success' ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="flex flex-wrap items-end gap-4 pt-6">
          <div className="space-y-1">
            <Label htmlFor="mark-class">Class</Label>
            <select
              id="mark-class"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={classId}
              onChange={(e) => {
                setClassId(e.target.value);
                setSectionId('');
              }}
            >
              <option value="">Choose a class</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mark-section">Section</Label>
            <select
              id="mark-section"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              disabled={!classId}
            >
              <option value="">All sections</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mark-subject">Subject</Label>
            <select
              id="mark-subject"
              className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              value={subjectId}
              onChange={(e) => setSubjectId(e.target.value)}
            >
              <option value="">Choose a subject</option>
              {(exam?.subjects ?? []).map((s) => (
                <option key={s.subjectId} value={s.subjectId}>
                  {s.subjectName} ({s.subjectCode}) — max {s.maxMarks}
                </option>
              ))}
            </select>
          </div>
          {rows.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => markAllAbsent(false)}>
              Clear absent flags
            </Button>
          )}
        </CardContent>
      </Card>

      {exam && exam.status !== 'OPEN' && (
        <Alert>
          <AlertDescription>
            This exam is {exam.status.toLowerCase()} — marks can only be entered while it is open.
          </AlertDescription>
        </Alert>
      )}

      {rows.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {selectedClass?.name ?? 'Class'} — {rows.length} student{rows.length === 1 ? '' : 's'} (max {maxMarks})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Roll</th>
                    <th className="py-2 pr-3 font-medium">Student</th>
                    <th className="py-2 pr-3 font-medium">Section</th>
                    <th className="py-2 pr-3 font-medium">Marks (0–{maxMarks})</th>
                    <th className="py-2 pr-3 font-medium">Absent</th>
                    <th className="py-2 font-medium">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const error = rowErrors[row.enrollmentId];
                    const isChanged =
                      row.mark &&
                      ((marks[row.enrollmentId] ?? '') !== String(row.mark.marksObtained) ||
                        (absent[row.enrollmentId] ?? false) !== row.mark.isAbsent);
                    return (
                      <tr key={row.enrollmentId} className="border-b last:border-0">
                        <td className="py-2 pr-3">{row.rollNo ?? '—'}</td>
                        <td className="py-2 pr-3">
                          <span className="font-medium">
                            {row.firstName} {row.lastName}
                          </span>
                          <span className="block text-xs text-muted-foreground">{row.admissionNo}</span>
                        </td>
                        <td className="py-2 pr-3">{row.sectionName}</td>
                        <td className="py-2 pr-3">
                          <Input
                            type="number"
                            min={0}
                            max={maxMarks}
                            step="0.5"
                            className={cn('w-28', error && 'border-destructive', isChanged && 'border-amber-500')}
                            value={marks[row.enrollmentId] ?? ''}
                            disabled={exam?.status !== 'OPEN'}
                            onChange={(e) => {
                              const value = e.target.value;
                              setMarks((prev) => ({ ...prev, [row.enrollmentId]: value }));
                              if (Number(value) !== 0) {
                                setAbsent((prev) => ({ ...prev, [row.enrollmentId]: false }));
                              }
                            }}
                            aria-label={`Marks for ${row.firstName} ${row.lastName}`}
                          />
                          {error && <span className="block text-xs text-destructive">{error}</span>}
                          {row.mark?.enteredByName && (
                            <span className="block text-xs text-muted-foreground">
                              Entered by {row.mark.enteredByName}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3">
                          <input
                            type="checkbox"
                            checked={absent[row.enrollmentId] ?? false}
                            disabled={exam?.status !== 'OPEN'}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setAbsent((prev) => ({ ...prev, [row.enrollmentId]: checked }));
                              if (checked) setMarks((prev) => ({ ...prev, [row.enrollmentId]: '0' }));
                            }}
                            aria-label={`Absent for ${row.firstName} ${row.lastName}`}
                            className="size-4"
                          />
                        </td>
                        <td className="py-2">
                          {row.mark?.grade ?? '—'}
                          {row.mark?.percent !== null && row.mark?.percent !== undefined && (
                            <span className="block text-xs text-muted-foreground">{row.mark.percent}%</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {needsReason && (
              <div className="space-y-1">
                <Label htmlFor="correction-reason">Reason for the correction (required)</Label>
                <Input
                  id="correction-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Rechecked — 2 marks missed"
                />
              </div>
            )}

            <Button onClick={() => void handleSave()} disabled={saving || exam?.status !== 'OPEN'}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Save marks
            </Button>
          </CardContent>
        </Card>
      )}

      {!loading && classId && subjectId && rows.length === 0 && (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            No students enrolled in this class for the exam&apos;s academic year.
          </CardContent>
        </Card>
      )}
    </div>
  );
}
