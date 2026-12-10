'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import {
  EXAM_STATUS_LABELS,
  EXAM_TYPE_LABELS,
  type ExamStatus,
  type PublicExam,
  type PublicSubject,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const STATUS_STYLES: Record<ExamStatus, string> = {
  DRAFT: 'bg-muted text-muted-foreground',
  OPEN: 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200',
  LOCKED: 'bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200',
  PUBLISHED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200',
};

export default function ExamDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const examId = params.id;

  const [exam, setExam] = useState<PublicExam | null>(null);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [unlockReason, setUnlockReason] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const [examData, subjectList] = await Promise.all([api.getExam(examId), api.listSubjects()]);
      setExam(examData);
      setSubjects(subjectList);
      const next: Record<string, number> = {};
      for (const s of examData.subjects) next[s.subjectId] = s.maxMarks;
      setSelected(next);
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
    void load();
  }, [load]);

  async function handleSaveSubjects() {
    const chosen = Object.entries(selected)
      .filter(([, max]) => max > 0)
      .map(([subjectId, maxMarks]) => ({ subjectId, maxMarks }));
    if (chosen.length === 0) {
      setNotice({ kind: 'error', message: 'Choose at least one subject for the exam.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await api.setExamSubjects(examId, chosen);
      setExam(updated);
      setNotice({ kind: 'success', message: `Subjects saved (${chosen.length} subject${chosen.length === 1 ? '' : 's'}).` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save subjects.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTransition(
    action: 'open' | 'lock' | 'publish' | 'unlock',
    fn: () => Promise<PublicExam>,
  ) {
    if (action === 'unlock' && unlockReason.trim().length < 3) {
      setNotice({ kind: 'error', message: 'A reason is required to unlock an exam.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const updated = await fn();
      setExam(updated);
      setUnlockReason('');
      setNotice({ kind: 'success', message: `Exam is now ${EXAM_STATUS_LABELS[updated.status]}.` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not change the exam status.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (
      !(await confirm({
        title: 'Delete this draft exam?',
        description: 'It has no marks yet, so nothing academic is lost. This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    try {
      await api.deleteExam(examId);
      router.push('/results');
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the exam.',
      });
    }
  }

  if (loading || !exam) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading exam" />
      </div>
    );
  }

  const editableSubjects = exam.status === 'DRAFT' || exam.status === 'OPEN';
  const canUnlock = exam.status === 'LOCKED' || exam.status === 'PUBLISHED';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/results" className="text-sm text-primary hover:underline">
            ← All exams
          </Link>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">{exam.name}</h2>
          <p className="text-muted-foreground">
            {EXAM_TYPE_LABELS[exam.type]} • {exam.academicYearName}
            {exam.termName ? ` • ${exam.termName}` : ''} • {exam.startDate} — {exam.endDate}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" asChild>
            <Link href={`/results/exams/${examId}/date-sheet`}>Date Sheet</Link>
          </Button>
          <span className={cn('rounded-full px-3 py-1 text-sm font-medium', STATUS_STYLES[exam.status])}>
            {EXAM_STATUS_LABELS[exam.status]}
          </span>
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'success' && <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}
      {dialog}

      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Exam status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {exam.status === 'DRAFT' &&
                'Draft: edit the exam and set up its subjects, then open it for mark entry.'}
              {exam.status === 'OPEN' && 'Open: teachers can enter and correct marks.'}
              {exam.status === 'LOCKED' && 'Locked: marks are frozen while results are checked.'}
              {exam.status === 'PUBLISHED' &&
                'Published: results and report cards are visible to students and parents.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {exam.status === 'DRAFT' && (
                <Button onClick={() => void handleTransition('open', () => api.openExam(examId))} disabled={busy}>
                  Open for mark entry
                </Button>
              )}
              {exam.status === 'OPEN' && (
                <>
                  <Button onClick={() => void handleTransition('lock', () => api.lockExam(examId))} disabled={busy}>
                    Lock
                  </Button>
                  <Button onClick={() => void handleTransition('publish', () => api.publishExam(examId))} disabled={busy}>
                    Publish results
                  </Button>
                </>
              )}
              {exam.status === 'LOCKED' && (
                <Button onClick={() => void handleTransition('publish', () => api.publishExam(examId))} disabled={busy}>
                  Publish results
                </Button>
              )}
              {canUnlock && (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="w-72"
                    placeholder="Reason for unlocking (required)"
                    value={unlockReason}
                    onChange={(e) => setUnlockReason(e.target.value)}
                  />
                  <Button
                    variant="outline"
                    onClick={() => void handleTransition('unlock', () => api.unlockExam(examId, unlockReason.trim()))}
                    disabled={busy}
                  >
                    Unlock
                  </Button>
                </div>
              )}
              {exam.status === 'DRAFT' && (
                <Button variant="destructive" onClick={() => void handleDelete()}>
                  <Trash2 className="size-4" /> Delete draft
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Mark entry</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Enter marks per class and subject. Teachers see only their own classes and subjects.
            </p>
            <Link href={`/results/exams/${examId}/marks`}>
              <Button variant="outline">Open mark entry</Button>
            </Link>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Results & rankings</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Class results with standard competition ranking, and per-student report cards.
            </p>
            <Link href={`/results/exams/${examId}/results`}>
              <Button variant="outline">View class results</Button>
            </Link>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Subjects in this exam</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {!editableSubjects && (
            <p className="text-sm text-muted-foreground">
              Subjects cannot be changed once an exam is locked or published.
            </p>
          )}
          <div className="space-y-2">
            {subjects.map((subject) => {
              const chosen = selected[subject.id] !== undefined;
              return (
                <div key={subject.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
                  <input
                    type="checkbox"
                    id={`subject-${subject.id}`}
                    checked={chosen}
                    disabled={!editableSubjects || !canManage}
                    onChange={(e) => {
                      setSelected((prev) => {
                        const next = { ...prev };
                        if (e.target.checked) next[subject.id] = 100;
                        else delete next[subject.id];
                        return next;
                      });
                    }}
                    className="size-4"
                  />
                  <Label htmlFor={`subject-${subject.id}`} className="min-w-40 font-medium">
                    {subject.name} ({subject.code})
                    {!subject.isCore && <span className="text-muted-foreground"> — non-core</span>}
                  </Label>
                  {chosen && (
                    <div className="flex items-center gap-2">
                      <Label htmlFor={`max-${subject.id}`} className="text-sm text-muted-foreground">
                        Max marks
                      </Label>
                      <Input
                        id={`max-${subject.id}`}
                        type="number"
                        min={1}
                        max={1000}
                        className="w-24"
                        disabled={!editableSubjects || !canManage}
                        value={selected[subject.id]}
                        onChange={(e) =>
                          setSelected((prev) => ({ ...prev, [subject.id]: Number(e.target.value) || 0 }))
                        }
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {canManage && editableSubjects && (
            <Button onClick={() => void handleSaveSubjects()} disabled={saving}>
              {saving && <Loader2 className="size-4 animate-spin" />}
              Save subjects
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
