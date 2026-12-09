'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { api, ApiClientError } from '@/lib/api-client';
import type { PublicAttemptTake } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { formatCountdown } from '@/lib/online-tests';
import { AlertTriangle } from 'lucide-react';

/** Test-taking page. One question at a time, answers save progressively, the countdown is display-only — the server enforces the deadline. */
export default function TakeTestPage() {
  const params = useParams<{ id: string }>();
  const attemptId = params.id;
  const router = useRouter();
  const [take, setTake] = useState<PublicAttemptTake | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [remaining, setRemaining] = useState(0);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [submitting, setSubmitting] = useState(false);
  const { confirm, dialog } = useConfirm();
  const submitGuard = useRef(false);
  const saveTimers = useRef<Record<string, number>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getOnlineTestTake(attemptId);
      setTake(data);
      // Saved answers ride on each question (q.answer is null when unanswered).
      const saved: Record<string, unknown> = {};
      for (const q of data.questions) {
        if (q.answer !== null) saved[q.questionId] = q.answer;
      }
      setAnswers(saved);
      setRemaining(data.remainingSeconds);
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 409 || err.status === 404)) {
        // Already submitted / expired / not yours — the result page is the right place.
        router.push(`/tests/attempts/${attemptId}`);
        return;
      }
      setError(err instanceof ApiClientError ? err.message : 'Could not load the test.');
    } finally {
      setLoading(false);
    }
  }, [attemptId, router]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = useCallback(async () => {
    if (submitGuard.current) return;
    submitGuard.current = true;
    setSubmitting(true);
    try {
      await api.submitOnlineTestAttempt(attemptId);
      router.push(`/tests/attempts/${attemptId}`);
    } catch (err) {
      submitGuard.current = false;
      setSubmitting(false);
      setError(err instanceof ApiClientError ? err.message : 'Could not submit the test.');
    }
  }, [attemptId, router]);

  // Countdown: display only. At zero the server has already expired the
  // attempt, so submit (which the server turns into the auto-submit).
  useEffect(() => {
    if (!take) return;
    const timer = window.setInterval(() => {
      setRemaining((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void submit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [take, submit]);

  function saveAnswer(questionId: string, value: unknown) {
    setSaveState('saving');
    const existing = saveTimers.current[questionId];
    if (existing) window.clearTimeout(existing);
    saveTimers.current[questionId] = window.setTimeout(() => {
      void (async () => {
        try {
          await api.saveOnlineTestAnswer(attemptId, { questionId, answer: value });
          setSaveState('saved');
        } catch {
          setSaveState('error');
        }
      })();
    }, 600);
  }

  function setAnswer(questionId: string, value: unknown) {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    saveAnswer(questionId, value);
  }

  function clearAnswer(questionId: string) {
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    saveAnswer(questionId, null);
  }

  if (loading) {
    return (
      <div className="space-y-6">
        <p className="py-8 text-sm text-muted-foreground">Loading your test…</p>
      </div>
    );
  }

  if (!take) {
    return (
      <div className="space-y-6">
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  const question = take.questions[index];
  if (!question) {
    return (
      <div className="space-y-6">
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>This test has no questions to show.</AlertDescription>
        </Alert>
      </div>
    );
  }
  const answeredCount = take.questions.filter((q) => answers[q.questionId] !== undefined).length;
  const lowTime = remaining <= 60;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{take.testTitle}</h1>
          <p className="text-sm text-muted-foreground">
            Question {index + 1} of {take.questions.length} · {answeredCount} answered · {take.durationMinutes} minutes total
          </p>
        </div>
        <div className={`rounded-lg border px-4 py-2 text-center ${lowTime ? 'border-destructive bg-destructive/10' : ''}`}>
          <p className="text-xs text-muted-foreground">Time left</p>
          <p className={`font-mono text-2xl font-bold ${lowTime ? 'text-destructive' : ''}`}>{formatCountdown(remaining)}</p>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {dialog}

      {saveState === 'error' && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>An answer could not be saved. Check your connection — your other answers are safe, and you can try again.</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {index + 1}. {question.prompt}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {question.marks} mark{question.marks === 1 ? '' : 's'} ·{' '}
            {question.type === 'MCQ' ? 'Multiple choice' : question.type === 'TRUE_FALSE' ? 'True / False' : 'Short answer'}
            {question.type === 'SHORT' ? ' — write your answer; a teacher will mark it.' : ' — marked automatically.'}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {(question.type === 'MCQ' || question.type === 'TRUE_FALSE') && (
            <div className="space-y-2">
              {question.options.map((option) => (
                <label key={option} className="flex cursor-pointer items-center gap-2 rounded-md border p-3 hover:bg-muted/50">
                  <input
                    type="radio"
                    name={`q-${question.questionId}`}
                    checked={answers[question.questionId] === option}
                    onChange={() => setAnswer(question.questionId, option)}
                  />
                  <span className="text-sm">{option}</span>
                </label>
              ))}
              {answers[question.questionId] !== undefined && (
                <Button variant="ghost" size="sm" onClick={() => clearAnswer(question.questionId)}>
                  Clear my answer
                </Button>
              )}
            </div>
          )}
          {question.type === 'SHORT' && (
            <div className="space-y-2">
              <textarea
                className="flex min-h-32 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
                value={typeof answers[question.questionId] === 'string' ? (answers[question.questionId] as string) : ''}
                onChange={(e) => setAnswer(question.questionId, e.target.value)}
                placeholder="Write your answer…"
              />
              <p className="text-xs text-muted-foreground">Your answer saves automatically as you type.</p>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed — will retry when you change an answer.' : 'All answers saved.'}
          </p>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" disabled={index === 0} onClick={() => setIndex((i) => i - 1)}>
          Previous
        </Button>
        <div className="flex flex-wrap gap-1">
          {take.questions.map((q, i) => (
            <button
              key={q.questionId}
              type="button"
              onClick={() => setIndex(i)}
              className={`flex size-8 items-center justify-center rounded-md border text-sm ${
                i === index
                  ? 'border-primary bg-primary text-primary-foreground'
                  : answers[q.questionId] !== undefined
                    ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                    : 'bg-transparent'
              }`}
              aria-label={`Go to question ${i + 1}${answers[q.questionId] !== undefined ? ' (answered)' : ''}`}
            >
              {i + 1}
            </button>
          ))}
        </div>
        {index < take.questions.length - 1 ? (
          <Button onClick={() => setIndex((i) => i + 1)}>Next</Button>
        ) : (
          <Button
            disabled={submitting}
            onClick={() => {
              void (async () => {
                const unanswered = take.questions.length - answeredCount;
                const confirmed = await confirm({
                  title: 'Submit your test?',
                  description:
                    unanswered > 0
                      ? `You have ${unanswered} unanswered question${unanswered === 1 ? '' : 's'}. Submit anyway?`
                      : 'You cannot change answers after this.',
                  confirmLabel: 'Submit test',
                });
                if (confirmed) {
                  void submit();
                }
              })();
            }}
          >
            {submitting ? 'Submitting…' : 'Submit test'}
          </Button>
        )}
      </div>
    </div>
  );
}
