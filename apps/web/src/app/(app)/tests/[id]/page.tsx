'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import type { PublicOnlineQuestion, PublicOnlineTest } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatDateTime, onlineTestStatusClasses, questionTypeClasses, testAttemptStatusClasses } from '@/lib/online-tests';
import { AlertTriangle, ArrowLeft } from 'lucide-react';

const isStaff = (role: string | undefined) =>
  role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'TEACHER';

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Test detail: questions, status actions and (for students) the start button. Staff pick questions from the bank here while the test is a draft. */
export default function TestDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const { user } = useAuth();
  const [test, setTest] = useState<PublicOnlineTest | null>(null);
  const [bank, setBank] = useState<PublicOnlineQuestion[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
  const [showPicker, setShowPicker] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const t = await api.getOnlineTest(id);
      setTest(t);
      setTitle(t.title);
      setInstructions(t.instructions ?? '');
      setDurationMinutes(t.durationMinutes);
      setOpensAt(toLocalInput(t.opensAt));
      setClosesAt(toLocalInput(t.closesAt));
      setSelected(t.questions.map((q) => q.questionId));
      if (isStaff(user?.role)) {
        const bankResult = await api.listOnlineQuestions({ classId: t.classId, subjectId: t.subjectId, sort: 'createdAt', order: 'asc', page: 1, pageSize: 100 });
        setBank(bankResult.data);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the test.');
    } finally {
      setLoading(false);
    }
  }, [id, user?.role]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAction(label: string, fn: () => Promise<void>) {
    setAction(label);
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : `Could not ${label}.`);
    } finally {
      setAction(null);
    }
  }

  async function handleSaveQuestions() {
    await runAction('save questions', async () => {
      await api.setOnlineTestQuestions(id, { questionIds: selected });
      setShowPicker(false);
    });
  }

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault();
    await runAction('save changes', async () => {
      await api.updateOnlineTest(id, {
        title: title.trim(),
        instructions: instructions.trim() || undefined,
        durationMinutes,
        opensAt: new Date(opensAt).toISOString(),
        closesAt: new Date(closesAt).toISOString(),
      });
      setShowEdit(false);
    });
  }

  async function handleStart() {
    setStarting(true);
    setError(null);
    try {
      const take = await api.startOnlineTestAttempt(id);
      router.push(`/tests/attempts/${take.attemptId}/take`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not start the test.');
    } finally {
      setStarting(false);
    }
  }

  const staff = isStaff(user?.role);
  const student = user?.role === 'STUDENT';
  const isDraft = test?.effectiveStatus === 'DRAFT';
  const canEdit = staff && isDraft;

  return (
    <div className="space-y-6">
      {dialog}
      <div>
        <Link href="/tests" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Online Tests
        </Link>
        {loading ? (
          <p className="py-8 text-sm text-muted-foreground">Loading test…</p>
        ) : !test ? (
          <p className="py-8 text-sm text-muted-foreground">Test not found.</p>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold">{test.title}</h1>
                <p className="text-sm text-muted-foreground">
                  {test.className} · {test.subjectName} · {test.academicYearName}
                  {test.termName ? ` · ${test.termName}` : ''} · {test.durationMinutes} min · {test.totalMarks} marks · {test.questionCount} question{test.questionCount === 1 ? '' : 's'}
                </p>
                <p className="text-sm text-muted-foreground">
                  Open {formatDateTime(test.opensAt)} — {formatDateTime(test.closesAt)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${onlineTestStatusClasses(test.effectiveStatus)}`}>
                  {test.effectiveStatus}
                </span>
                {test.pendingManualCount > 0 && staff && (
                  <span className="inline-flex rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">
                    {test.pendingManualCount} answer{test.pendingManualCount === 1 ? '' : 's'} to mark
                  </span>
                )}
              </div>
            </div>

            {test.instructions && <p className="mt-3 text-sm">{test.instructions}</p>}

            {error && (
              <Alert variant="destructive" className="mt-4">
                <AlertTriangle className="size-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              {staff && (
                <Link href={`/tests/${test.id}/reports`}>
                  <Button variant="outline">Reports</Button>
                </Link>
              )}
              {canEdit && (
                <>
                  <Button variant="outline" onClick={() => setShowEdit((v) => !v)}>Edit details</Button>
                  <Button variant="outline" onClick={() => setShowPicker((v) => !v)}>
                    {showPicker ? 'Hide question picker' : 'Set questions'}
                  </Button>
                  <Button
                    disabled={action !== null}
                    onClick={() => void runAction('publish', async () => { await api.publishOnlineTest(id); })}
                  >
                    {action === 'publish' ? 'Publishing…' : 'Publish'}
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={action !== null}
                    onClick={() => {
                      void (async () => {
                        if (
                          await confirm({
                            title: 'Delete this draft test?',
                            description: 'Its questions stay in the bank. This cannot be undone.',
                            confirmLabel: 'Delete',
                            variant: 'destructive',
                          })
                        ) {
                          void runAction('delete', async () => {
                            await api.deleteOnlineTest(id);
                            router.push('/tests');
                          });
                        }
                      })();
                    }}
                  >
                    Delete
                  </Button>
                </>
              )}
              {staff && !isDraft && test.effectiveStatus !== 'CLOSED' && (
                <Button
                  variant="outline"
                  disabled={action !== null}
                  onClick={() => {
                    void (async () => {
                      if (
                        await confirm({
                          title: 'Close this test now?',
                          description:
                            'Any attempt in progress will be auto-submitted with the answers saved so far.',
                          confirmLabel: 'Close test',
                        })
                      ) {
                        void runAction('close', async () => {
                          await api.closeOnlineTest(id);
                        });
                      }
                    })();
                  }}
                >
                  {action === 'close' ? 'Closing…' : 'Close test'}
                </Button>
              )}
              {student && test.isOpenNow && !test.myAttempt && (
                <Button disabled={starting} onClick={() => void handleStart()}>
                  {starting ? 'Starting…' : 'Start test'}
                </Button>
              )}
              {student && test.myAttempt?.status === 'IN_PROGRESS' && (
                <Link href={`/tests/attempts/${test.myAttempt.id}/take`}>
                  <Button>Continue test</Button>
                </Link>
              )}
              {student && test.myAttempt && test.myAttempt.status !== 'IN_PROGRESS' && (
                <Link href={`/tests/attempts/${test.myAttempt.id}`}>
                  <Button variant="outline">View my result</Button>
                </Link>
              )}
              {student && !test.isOpenNow && !test.myAttempt && (
                <p className="text-sm text-muted-foreground">
                  {test.effectiveStatus === 'CLOSED' ? 'This test has closed.' : 'This test has not opened yet.'}
                </p>
              )}
            </div>

            {student && test.myAttempt && (
              <p className="mt-3 text-sm">
                Your attempt:{' '}
                <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${testAttemptStatusClasses(test.myAttempt.status)}`}>
                  {test.myAttempt.status === 'SUBMITTED'
                    ? `Submitted — ${test.myAttempt.score}/${test.myAttempt.maxScore}`
                    : test.myAttempt.status === 'EXPIRED'
                      ? `Time expired — ${test.myAttempt.score}/${test.myAttempt.maxScore}`
                      : 'In progress'}
                </span>
              </p>
            )}

            {showEdit && canEdit && (
              <Card className="mt-4">
                <CardHeader>
                  <CardTitle>Edit test details</CardTitle>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleEdit} className="space-y-4">
                    <div className="space-y-1">
                      <Label htmlFor="e-title">Title</Label>
                      <Input id="e-title" value={title} onChange={(e) => setTitle(e.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="e-instructions">Instructions</Label>
                      <textarea
                        id="e-instructions"
                        className="flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
                        value={instructions}
                        onChange={(e) => setInstructions(e.target.value)}
                      />
                    </div>
                    <div className="grid gap-4 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="e-duration">Duration (minutes)</Label>
                        <Input id="e-duration" type="number" min={1} max={480} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="e-opens">Opens at</Label>
                        <Input id="e-opens" type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="e-closes">Closes at</Label>
                        <Input id="e-closes" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} required />
                      </div>
                    </div>
                    <Button type="submit" disabled={action !== null}>{action === 'save changes' ? 'Saving…' : 'Save changes'}</Button>
                  </form>
                </CardContent>
              </Card>
            )}

            {showPicker && canEdit && (
              <Card className="mt-4">
                <CardHeader>
                  <CardTitle>Pick questions from the bank</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Only questions for {test.className} · {test.subjectName} are shown. The order below is the order students see them (unless shuffling is on).
                  </p>
                  {bank.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No questions in the bank for this class and subject yet.{' '}
                      <Link href="/tests/questions" className="underline">Add some in the question bank</Link>.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {bank.map((q) => (
                        <label key={q.id} className="flex cursor-pointer items-start gap-2 rounded-md border p-3">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={selected.includes(q.id)}
                            onChange={(e) => {
                              setSelected((prev) =>
                                e.target.checked ? [...prev, q.id] : prev.filter((x) => x !== q.id),
                              );
                            }}
                          />
                          <span className="flex-1">
                            <span className="block text-sm font-medium">{q.prompt}</span>
                            <span className="text-xs text-muted-foreground">
                              {q.type === 'MCQ' ? 'Multiple choice' : q.type === 'TRUE_FALSE' ? 'True / False' : 'Short answer'} · {q.marks} mark{q.marks === 1 ? '' : 's'} · {q.difficulty.charAt(0) + q.difficulty.slice(1).toLowerCase()}
                              {q.topic ? ` · ${q.topic}` : ''}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                  <Button disabled={action !== null} onClick={() => void handleSaveQuestions()}>
                    {action === 'save questions' ? 'Saving…' : `Save ${selected.length} question${selected.length === 1 ? '' : 's'}`}
                  </Button>
                </CardContent>
              </Card>
            )}

            <Card className="mt-4">
              <CardHeader>
                <CardTitle>Questions ({test.questionCount})</CardTitle>
              </CardHeader>
              <CardContent>
                {test.questions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No questions yet.{' '}
                    {canEdit ? 'Use “Set questions” above to pick them from the bank.' : 'The teacher has not added questions yet.'}
                  </p>
                ) : (
                  <ol className="space-y-3">
                    {test.questions.map((q, i) => (
                      <li key={q.questionId} className="rounded-md border p-3">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-sm font-medium">
                            {i + 1}. {q.prompt}
                          </span>
                          <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${questionTypeClasses(q.type)}`}>
                            {q.type === 'MCQ' ? 'Multiple choice' : q.type === 'TRUE_FALSE' ? 'True / False' : 'Short answer'}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{q.marks} mark{q.marks === 1 ? '' : 's'}{q.topic ? ` · ${q.topic}` : ''} · {q.difficulty.charAt(0) + q.difficulty.slice(1).toLowerCase()}</p>
                      </li>
                    ))}
                  </ol>
                )}
                {staff && test.attemptCount > 0 && (
                  <p className="mt-4 text-sm text-muted-foreground">{test.attemptCount} attempt{test.attemptCount === 1 ? '' : 's'} so far.</p>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
