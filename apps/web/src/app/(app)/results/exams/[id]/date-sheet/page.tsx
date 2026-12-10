'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { CheckCircle2, Loader2, Pencil, Trash2 } from 'lucide-react';
import type {
  CreateDateSheetRowInput,
  PublicClass,
  PublicDateSheet,
  PublicExam,
  PublicTeacher,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const STATUS_STYLES: Record<string, string> = {
  DRAFT: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  PUBLISHED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200',
};

function formatExamDate(value: string): string {
  return new Date(`${value}T00:00:00`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

type RowForm = {
  classId: string;
  subjectId: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  invigilatorId: string;
};

const EMPTY_FORM: RowForm = {
  classId: '',
  subjectId: '',
  date: '',
  startTime: '09:00',
  endTime: '11:00',
  room: '',
  invigilatorId: '',
};

export default function ExamDateSheetPage() {
  const params = useParams<{ id: string }>();
  const examId = params.id;
  const { user } = useAuth();
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const [exam, setExam] = useState<PublicExam | null>(null);
  const [sheet, setSheet] = useState<PublicDateSheet | null>(null);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [teachers, setTeachers] = useState<PublicTeacher[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [savingRow, setSavingRow] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [classFilter, setClassFilter] = useState('');
  const [form, setForm] = useState<RowForm>(EMPTY_FORM);
  const [editingRowId, setEditingRowId] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const examData = await api.getExam(examId);
      setExam(examData);
      const [sheetData, classList, teacherList] = await Promise.all([
        api.getDateSheet(examId).catch((err: unknown) => {
          // 404 means no date sheet yet (or, for students/parents, that
          // it has not been published) — both are a normal empty state.
          if (err instanceof ApiClientError && err.status === 404) return null;
          throw err;
        }),
        canManage ? api.listClasses(examData.academicYearId) : Promise.resolve([]),
        canManage
          ? api.listTeachers({ status: 'ACTIVE', page: 1, pageSize: 100 }).then((r) => r.data)
          : Promise.resolve([]),
      ]);
      setSheet(sheetData);
      setClasses(classList);
      setTeachers(teacherList);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the date sheet.',
      });
    } finally {
      setLoading(false);
    }
  }, [examId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  const visibleRows = (sheet?.rows ?? []).filter(
    (r) => !classFilter || r.classId === classFilter,
  );
  const filterClassName = classFilter
    ? (sheet?.rows.find((r) => r.classId === classFilter)?.className ??
      classes.find((c) => c.id === classFilter)?.name ??
      '')
    : '';
  const classNames = [...new Set((sheet?.rows ?? []).map((r) => r.className))];
  // Class filter options come from the rows themselves, so the filter works
  // for every role (teachers/students/parents never load the full class list).
  const rowClasses = [...new Map((sheet?.rows ?? []).map((r) => [r.classId, r.className])).entries()];

  async function handleCreateSheet() {
    setBusy(true);
    setNotice(null);
    try {
      const created = await api.createDateSheet(examId);
      setSheet(created);
      setNotice({ kind: 'success', message: 'Date sheet created. Add the first row below.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not create the date sheet.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish(publish: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const updated = publish ? await api.publishDateSheet(examId) : await api.unpublishDateSheet(examId);
      setSheet(updated);
      setNotice({
        kind: 'success',
        message: publish
          ? 'Date sheet published — students and parents can now see their class.'
          : 'Date sheet unpublished — hidden from students and parents again.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not change the date sheet status.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSheet() {
    if (
      !(await confirm({
        title: 'Delete this date sheet?',
        description: 'All rows are deleted with it. This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await api.deleteDateSheet(examId);
      setSheet(null);
      setForm(EMPTY_FORM);
      setEditingRowId(null);
      setNotice({ kind: 'success', message: 'Date sheet deleted.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the date sheet.',
      });
    } finally {
      setBusy(false);
    }
  }

  function startEdit(rowId: string) {
    const row = sheet?.rows.find((r) => r.id === rowId);
    if (!row) return;
    setEditingRowId(rowId);
    setForm({
      classId: row.classId,
      subjectId: row.subjectId,
      date: row.date,
      startTime: row.startTime,
      endTime: row.endTime,
      room: row.room ?? '',
      invigilatorId: row.invigilatorId ?? '',
    });
    setNotice(null);
  }

  function cancelEdit() {
    setEditingRowId(null);
    setForm(EMPTY_FORM);
  }

  async function handleSaveRow() {
    if (!form.classId || !form.subjectId || !form.date) {
      setNotice({ kind: 'error', message: 'Choose a class, a subject and a date.' });
      return;
    }
    if (form.endTime <= form.startTime) {
      setNotice({ kind: 'error', message: 'End time must be after start time.' });
      return;
    }
    const payload: CreateDateSheetRowInput = {
      classId: form.classId,
      subjectId: form.subjectId,
      date: form.date,
      startTime: form.startTime,
      endTime: form.endTime,
      room: form.room.trim() ? form.room.trim() : null,
      invigilatorId: form.invigilatorId ? form.invigilatorId : null,
    };
    setSavingRow(true);
    setNotice(null);
    try {
      const updated = editingRowId
        ? await api.updateDateSheetRow(examId, editingRowId, payload)
        : await api.addDateSheetRow(examId, payload);
      setSheet(updated);
      setNotice({
        kind: 'success',
        message: editingRowId ? 'Row updated.' : 'Row added to the date sheet.',
      });
      cancelEdit();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save the row.',
      });
    } finally {
      setSavingRow(false);
    }
  }

  async function handleDeleteRow(rowId: string) {
    if (
      !(await confirm({
        title: 'Delete this row?',
        description: 'The subject is removed from the date sheet for this class. This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.deleteDateSheetRow(examId, rowId);
      setSheet(updated);
      if (editingRowId === rowId) cancelEdit();
      setNotice({ kind: 'success', message: 'Row deleted.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the row.',
      });
    } finally {
      setBusy(false);
    }
  }

  if (loading || !exam) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading date sheet…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PrintHeader
        title={`Date Sheet — ${exam.name}`}
        subtitle={[
          exam.termName,
          exam.academicYearName,
          filterClassName || 'All classes',
          `${exam.startDate} — ${exam.endDate}`,
        ]
          .filter(Boolean)
          .join(' • ')}
      />
      <div className="no-print">
        <Link href={`/results/exams/${examId}`} className="text-sm text-primary hover:underline">
          ← Back to {exam.name}
        </Link>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">Date Sheet</h2>
        <p className="text-muted-foreground">
          {exam.name} • {exam.academicYearName}
          {exam.termName ? ` • ${exam.termName}` : ''} • {exam.startDate} — {exam.endDate}
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'} className="no-print">
          {notice.kind === 'success' && <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}
      {dialog}

      {!sheet && (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="font-medium">
              {canManage
                ? 'No date sheet for this exam yet.'
                : 'The date sheet has not been published yet.'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {canManage
                ? 'Create one, add a row per class and subject, then publish it so students and parents can see it.'
                : 'Please check back once the school office publishes it.'}
            </p>
            {canManage && (
              <Button className="mt-4" onClick={() => void handleCreateSheet()} disabled={busy}>
                Create date sheet
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {sheet && (
        <>
          <div className="flex flex-wrap items-center gap-3 no-print">
            <span
              className={cn('rounded-full px-3 py-1 text-sm font-medium', STATUS_STYLES[sheet.status])}
            >
              {sheet.status === 'PUBLISHED' ? 'Published' : 'Draft'}
            </span>
            {sheet.status === 'DRAFT' && (
              <p className="text-sm text-muted-foreground">
                Draft — visible only to staff until it is published.
              </p>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {canManage && sheet.status === 'DRAFT' && (
                <Button onClick={() => void handlePublish(true)} disabled={busy}>
                  Publish
                </Button>
              )}
              {canManage && sheet.status === 'PUBLISHED' && (
                <Button variant="outline" onClick={() => void handlePublish(false)} disabled={busy}>
                  Unpublish
                </Button>
              )}
              {canManage && sheet.status === 'DRAFT' && (
                <Button variant="destructive" onClick={() => void handleDeleteSheet()} disabled={busy}>
                  <Trash2 className="size-4" /> Delete date sheet
                </Button>
              )}
              <PrintButton />
            </div>
          </div>

          <Card className="print-card">
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <CardTitle className="text-base">
                Timetable{filterClassName ? ` — ${filterClassName}` : ''}
              </CardTitle>
              <label className="flex items-center gap-2 text-sm no-print">
                Class
                <select
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                >
                  <option value="">All classes</option>
                  {rowClasses.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </CardHeader>
            <CardContent>
              {visibleRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  {sheet.rows.length === 0
                    ? 'No rows yet — add the first one below.'
                    : 'No rows for this class.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Date</th>
                        <th className="py-2 pr-3 font-medium">Time</th>
                        <th className="py-2 pr-3 font-medium">Class</th>
                        <th className="py-2 pr-3 font-medium">Subject</th>
                        <th className="py-2 pr-3 font-medium">Room</th>
                        <th className="py-2 pr-3 font-medium">Invigilator</th>
                        {canManage && <th className="print-hidden-col py-2 font-medium">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleRows.map((row) => (
                        <tr key={row.id} className="border-b last:border-0">
                          <td className="py-2 pr-3 font-medium whitespace-nowrap">
                            {formatExamDate(row.date)}
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">
                            {row.startTime} – {row.endTime}
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">{row.className}</td>
                          <td className="py-2 pr-3">
                            {row.subjectName} ({row.subjectCode})
                          </td>
                          <td className="py-2 pr-3 whitespace-nowrap">{row.room ?? '—'}</td>
                          <td className="py-2 pr-3">{row.invigilatorName ?? '—'}</td>
                          {canManage && (
                            <td className="print-hidden-col py-2">
                              <div className="flex gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => startEdit(row.id)}
                                  disabled={busy}
                                >
                                  <Pencil className="size-4" /> Edit
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => void handleDeleteRow(row.id)}
                                  disabled={busy}
                                >
                                  <Trash2 className="size-4" /> Delete
                                </Button>
                              </div>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {canManage && (
            <Card className="no-print">
              <CardHeader>
                <CardTitle className="text-base">
                  {editingRowId ? 'Edit row' : 'Add a row'}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="ds-class">Class</Label>
                    <select
                      id="ds-class"
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={form.classId}
                      onChange={(e) => setForm((f) => ({ ...f, classId: e.target.value }))}
                    >
                      <option value="">Select a class</option>
                      {classes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ds-subject">Subject</Label>
                    <select
                      id="ds-subject"
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={form.subjectId}
                      onChange={(e) => setForm((f) => ({ ...f, subjectId: e.target.value }))}
                    >
                      <option value="">Select a subject</option>
                      {exam.subjects.map((s) => (
                        <option key={s.subjectId} value={s.subjectId}>
                          {s.subjectName} ({s.subjectCode})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ds-date">Date</Label>
                    <Input
                      id="ds-date"
                      type="date"
                      min={exam.startDate}
                      max={exam.endDate}
                      value={form.date}
                      onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                    />
                    <p className="text-xs text-muted-foreground">
                      Must fall inside the exam ({exam.startDate} — {exam.endDate}).
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ds-start">Start time</Label>
                    <Input
                      id="ds-start"
                      type="time"
                      value={form.startTime}
                      onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ds-end">End time</Label>
                    <Input
                      id="ds-end"
                      type="time"
                      value={form.endTime}
                      onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ds-room">Room (optional)</Label>
                    <Input
                      id="ds-room"
                      placeholder="Room 1"
                      value={form.room}
                      onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ds-invigilator">Invigilator (optional)</Label>
                    <select
                      id="ds-invigilator"
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={form.invigilatorId}
                      onChange={(e) => setForm((f) => ({ ...f, invigilatorId: e.target.value }))}
                    >
                      <option value="">No invigilator</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.firstName} {t.lastName} ({t.employeeNo})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  One row per class + subject. Two papers for the same class on the same day must
                  not overlap.
                </p>
                <div className="flex gap-2">
                  <Button onClick={() => void handleSaveRow()} disabled={savingRow}>
                    {savingRow ? 'Saving…' : editingRowId ? 'Save changes' : 'Add row'}
                  </Button>
                  {editingRowId && (
                    <Button variant="outline" onClick={cancelEdit} disabled={savingRow}>
                      Cancel edit
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {sheet.status === 'DRAFT' && canManage && (
            <p className="text-sm text-muted-foreground no-print">
              Publish the date sheet when it is complete — students and parents will then see only
              their own class.
            </p>
          )}
          {sheet.status === 'PUBLISHED' && (
            <p className="text-sm text-muted-foreground no-print">
              Published — students and parents see only their own class{ classNames.length > 1 ? ` (${classNames.join(', ')})` : ''}.
            </p>
          )}
        </>
      )}
    </div>
  );
}
