'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import type { PublicOnlineTestAttempt } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatDateTime, testAttemptStatusClasses } from '@/lib/online-tests';
import { AlertTriangle, ArrowLeft, Check, X } from 'lucide-react';

const isStaff = (role: string | undefined) =>
  role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'TEACHER';

/** Attempt result: score, per-question review, and teacher marking of short answers. Correct answers appear only after the test closes (or to staff). */
export default function AttemptResultPage() {
  const params = useParams<{ id: string }>();
  const attemptId = params.id;
  const { user } = useAuth();
  const [attempt, setAttempt] = useState<PublicOnlineTestAttempt | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [markValues, setMarkValues] = useState<Record<string, number>>({});
  const [marking, setMarking] = useState<string | null>(null);
  const [markError, setMarkError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getOnlineTestAttempt(attemptId);
      setAttempt(data);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the attempt.');
    } finally {
      setLoading(false);
    }
  }, [attemptId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleMark(questionId: string, marks: number) {
    setMarking(questionId);
    setMarkError(null);
    try {
      const updated = await api.markOnlineTestAnswer(attemptId, questionId, { marksAwarded: marks });
      setAttempt(updated);
    } catch (err) {
      setMarkError(err instanceof ApiClientError ? err.message : 'Could not save the mark.');
    } finally {
      setMarking(null);
    }
  }

  const staff = isStaff(user?.role);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/tests" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> Online Tests
        </Link>
        {loading ? (
          <p className="py-8 text-sm text-muted-foreground">Loading result…</p>
        ) : !attempt ? (
          <p className="py-8 text-sm text-muted-foreground">Attempt not found.</p>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-2xl font-bold">{attempt.testTitle}</h1>
                <p className="text-sm text-muted-foreground">
                  {attempt.studentName} · {attempt.admissionNo} · started {formatDateTime(attempt.startedAt)}
                  {attempt.submittedAt ? ` · submitted ${formatDateTime(attempt.submittedAt)}` : ''}
                </p>
              </div>
              <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${testAttemptStatusClasses(attempt.status)}`}>
                {attempt.status === 'SUBMITTED' ? 'Submitted' : attempt.status === 'EXPIRED' ? 'Time expired' : 'In progress'}
              </span>
            </div>

            {error && (
              <Alert variant="destructive" className="mt-4">
                <AlertTriangle className="size-4" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <Card className="mt-4">
              <CardContent className="flex flex-wrap items-center gap-6 pt-6">
                <div>
                  <p className="text-xs text-muted-foreground">Score</p>
                  <p className="text-3xl font-bold">
                    {attempt.score} <span className="text-lg text-muted-foreground">/ {attempt.maxScore}</span>
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Percentage</p>
                  <p className="text-3xl font-bold">{attempt.percent}%</p>
                </div>
                {attempt.pendingManualCount > 0 && (
                  <div>
                    <p className="text-xs text-muted-foreground">Waiting for marking</p>
                    <p className="text-3xl font-bold text-amber-600 dark:text-amber-400">{attempt.pendingManualCount}</p>
                  </div>
                )}
                {attempt.status === 'IN_PROGRESS' && (
                  <Link href={`/tests/attempts/${attempt.id}/take`}>
                    <Button>Continue test</Button>
                  </Link>
                )}
              </CardContent>
            </Card>

            {!attempt.showCorrectAnswers && attempt.status !== 'IN_PROGRESS' && (
              <p className="text-sm text-muted-foreground">
                The correct answers will be shown here once the test closes.
              </p>
            )}

            <div className="space-y-3">
              {attempt.answers.map((a, i) => {
                const unmarked = a.isCorrect === null && a.marksAwarded === null;
                const canMark = staff && a.type === 'SHORT' && attempt.status !== 'IN_PROGRESS';
                return (
                  <Card key={a.questionId}>
                    <CardHeader>
                      <CardTitle className="flex items-start justify-between gap-2 text-base">
                        <span>
                          {i + 1}. {a.prompt}
                        </span>
                        <span className="shrink-0 text-sm font-normal text-muted-foreground">
                          {a.marksAwarded ?? 0} / {a.marks} mark{a.marks === 1 ? '' : 's'}
                        </span>
                      </CardTitle>
                      <p className="text-sm text-muted-foreground">
                        {a.type === 'MCQ' ? 'Multiple choice' : a.type === 'TRUE_FALSE' ? 'True / False' : 'Short answer'}
                      </p>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {a.type !== 'SHORT' && a.options.length > 0 && (
                        <div className="space-y-1">
                          {a.options.map((option) => {
                            const selected = a.answer === option;
                            const isCorrectOption = attempt.showCorrectAnswers && a.correctAnswer === option;
                            return (
                              <div
                                key={option}
                                className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                                  isCorrectOption
                                    ? 'border-emerald-500 bg-emerald-500/10'
                                    : selected
                                      ? 'border-destructive bg-destructive/10'
                                      : ''
                                }`}
                              >
                                {isCorrectOption && <Check className="size-4 text-emerald-600" />}
                                {selected && !isCorrectOption && <X className="size-4 text-destructive" />}
                                <span>{option}</span>
                                {selected && <span className="ml-auto text-xs text-muted-foreground">Your answer</span>}
                                {isCorrectOption && !selected && <span className="ml-auto text-xs text-muted-foreground">Correct answer</span>}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {a.type === 'SHORT' && (
                        <div className="rounded-md border px-3 py-2 text-sm">
                          <p className="text-xs text-muted-foreground">Student&apos;s answer</p>
                          <p>{typeof a.answer === 'string' && a.answer.length > 0 ? a.answer : '— no answer given —'}</p>
                          {attempt.showCorrectAnswers && a.correctAnswer !== null && (
                            <p className="mt-2">
                              <span className="text-xs text-muted-foreground">Expected answer: </span>
                              {String(a.correctAnswer)}
                            </p>
                          )}
                        </div>
                      )}
                      {unmarked && (
                        <p className="text-sm text-amber-600 dark:text-amber-400">Waiting for a teacher to mark this answer.</p>
                      )}
                      {canMark && (
                        <div className="flex flex-wrap items-end gap-2">
                          <div className="space-y-1">
                            <Label htmlFor={`mark-${a.questionId}`}>Marks (0–{a.marks})</Label>
                            <Input
                              id={`mark-${a.questionId}`}
                              type="number"
                              min={0}
                              max={a.marks}
                              className="w-24"
                              value={markValues[a.questionId] ?? a.marks}
                              onChange={(e) => setMarkValues((prev) => ({ ...prev, [a.questionId]: Number(e.target.value) }))}
                            />
                          </div>
                          <Button
                            size="sm"
                            disabled={marking === a.questionId}
                            onClick={() => void handleMark(a.questionId, markValues[a.questionId] ?? a.marks)}
                          >
                            {marking === a.questionId ? 'Saving…' : unmarked ? 'Mark answer' : 'Update mark'}
                          </Button>
                          {markError && marking === a.questionId && (
                            <span className="text-sm text-destructive">{markError}</span>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            <div className="flex gap-2">
              <Link href={`/tests/${attempt.testId}`}>
                <Button variant="outline">Back to test</Button>
              </Link>
              {staff && (
                <Link href={`/tests/${attempt.testId}/reports`}>
                  <Button variant="outline">Class report</Button>
                </Link>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
