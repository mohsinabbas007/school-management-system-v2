'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Loader2 } from 'lucide-react';
import {
  PROMOTION_OUTCOME_LABELS,
  type PromotionRunSummary,
  type PublicClass,
  type PublicExam,
  type PublicPromotionRule,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';
import { api, ApiClientError } from '@/lib/api-client';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

interface YearOption {
  id: string;
  name: string;
  isCurrent: boolean;
}

export default function PromotionPage() {
  const [years, setYears] = useState<YearOption[]>([]);
  const [fromYearId, setFromYearId] = useState('');
  const [fromClassId, setFromClassId] = useState('');
  const [toYearId, setToYearId] = useState('');
  const [examId, setExamId] = useState('');
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [exams, setExams] = useState<PublicExam[]>([]);
  const [rule, setRule] = useState<PublicPromotionRule | null>(null);
  const [ruleDraft, setRuleDraft] = useState({
    minPercent: '40',
    minPerSubjectPercent: '',
    maxFailedSubjects: '',
    requireAttendancePercent: '',
  });
  const [run, setRun] = useState<PromotionRunSummary | null>(null);
  const [runs, setRuns] = useState<PromotionRunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();
  const toast = useToast();
  const [overrides, setOverrides] = useState<Record<string, { outcome: 'PROMOTE' | 'REPEAT'; reason: string }>>({});

  useEffect(() => {
    (async () => {
      try {
        const [yearList, runList] = await Promise.all([api.listPromotionYears(), api.listPromotionRuns()]);
        setYears(yearList);
        setRuns(runList);
        const current = yearList.find((y) => y.isCurrent) ?? yearList[0];
        if (current) setFromYearId(current.id);
        const next = yearList.find((y) => !y.isCurrent);
        if (next) setToYearId(next.id);
      } catch (err) {
        setNotice({
          kind: 'error',
          message: err instanceof ApiClientError ? err.message : 'Could not load promotion data.',
        });
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const loadClasses = useCallback(async () => {
    if (!fromYearId) return;
    try {
      setClasses(await api.listClasses(fromYearId));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load classes.',
      });
    }
  }, [fromYearId]);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  const loadExams = useCallback(async () => {
    if (!fromYearId) return;
    try {
      setExams(await api.listExams({ academicYearId: fromYearId, status: 'PUBLISHED' }));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load exams.',
      });
    }
  }, [fromYearId]);

  useEffect(() => {
    void loadExams();
  }, [loadExams]);

  const loadRule = useCallback(async () => {
    if (!fromYearId || !fromClassId) {
      setRule(null);
      return;
    }
    try {
      const r = await api.getPromotionRule(fromYearId, fromClassId);
      setRule(r);
      setRuleDraft({
        minPercent: String(r.minPercent),
        minPerSubjectPercent: r.minPerSubjectPercent === null ? '' : String(r.minPerSubjectPercent),
        maxFailedSubjects: r.maxFailedSubjects === null ? '' : String(r.maxFailedSubjects),
        requireAttendancePercent:
          r.requireAttendancePercent === null ? '' : String(r.requireAttendancePercent),
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the promotion rule.',
      });
    }
  }, [fromYearId, fromClassId]);

  useEffect(() => {
    void loadRule();
  }, [loadRule]);

  async function handleSaveRule() {
    const minPercent = Number(ruleDraft.minPercent);
    if (!Number.isFinite(minPercent) || minPercent < 0 || minPercent > 100) {
      setNotice({ kind: 'error', message: 'The pass mark must be a percent from 0 to 100.' });
      return;
    }
    const parseOptional = (value: string) => {
      if (value.trim() === '') return null;
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    };
    setBusy(true);
    setNotice(null);
    try {
      const saved = await api.upsertPromotionRule({
        academicYearId: fromYearId,
        classId: fromClassId,
        minPercent,
        minPerSubjectPercent: parseOptional(ruleDraft.minPerSubjectPercent),
        maxFailedSubjects:
          ruleDraft.maxFailedSubjects.trim() === '' ? null : Math.floor(Number(ruleDraft.maxFailedSubjects)),
        requireAttendancePercent: parseOptional(ruleDraft.requireAttendancePercent),
      });
      setRule(saved);
      setNotice({ kind: 'success', message: 'Promotion rule saved.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save the rule.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview() {
    if (!fromYearId || !fromClassId || !toYearId || !examId) {
      setNotice({ kind: 'error', message: 'Choose the year, class, target year and exam first.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const preview = await api.previewPromotion({
        fromAcademicYearId: fromYearId,
        fromClassId,
        toAcademicYearId: toYearId,
        examId,
      });
      setRun(preview);
      setOverrides({});
      setRuns(await api.listPromotionRuns());
      setNotice({
        kind: 'success',
        message: `Preview ready: ${preview.promoteCount} promote, ${preview.repeatCount} repeat, ${preview.borderlineCount} borderline. No enrolments were created.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not preview promotion.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleOverride(decisionId: string) {
    const override = overrides[decisionId];
    if (!override || override.reason.trim().length < 3) {
      setNotice({ kind: 'error', message: 'A reason is required for a manual override.' });
      return;
    }
    if (!run) return;
    setBusy(true);
    setNotice(null);
    try {
      const updated = await api.overridePromotionDecision(run.id, decisionId, {
        outcome: override.outcome,
        overrideReason: override.reason.trim(),
      });
      setRun(updated);
      setNotice({ kind: 'success', message: 'Override saved.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save the override.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm() {
    if (!run) return;
    if (
      !(await confirm({
        title: 'Confirm this promotion run?',
        description: `${run.promoteCount} student(s) will be promoted and ${run.repeatCount} will repeat. This creates next-year enrolments.`,
        confirmLabel: 'Confirm promotion',
      }))
    ) {
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const confirmed = await api.confirmPromotionRun(run.id);
      setRun(confirmed);
      setRuns(await api.listPromotionRuns());
      toast.success('Promotion confirmed — next-year enrolments created.');
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not confirm the run.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!run) return;
    setBusy(true);
    try {
      const cancelled = await api.cancelPromotionRun(run.id);
      setRun(cancelled);
      setRuns(await api.listPromotionRuns());
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not cancel the run.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function openRun(id: string) {
    try {
      setRun(await api.getPromotionRun(id));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the run.',
      });
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading promotion" />
      </div>
    );
  }

  const fromClass = classes.find((c) => c.id === fromClassId);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/results" className="text-sm text-primary hover:underline">
          ← All results
        </Link>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">Promotion</h2>
        <p className="text-muted-foreground">
          Preview who promotes and who repeats before anything is committed. Confirming creates new
          enrolments in the target year — previous years&apos; records are never overwritten.
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          {notice.kind === 'success' && <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}
      {dialog}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">New preview</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="promo-from-year">From academic year</Label>
              <select
                id="promo-from-year"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={fromYearId}
                onChange={(e) => {
                  setFromYearId(e.target.value);
                  setFromClassId('');
                  setExamId('');
                  setRun(null);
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
              <Label htmlFor="promo-class">Class</Label>
              <select
                id="promo-class"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={fromClassId}
                onChange={(e) => {
                  setFromClassId(e.target.value);
                  setRun(null);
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
              <Label htmlFor="promo-to-year">To academic year</Label>
              <select
                id="promo-to-year"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={toYearId}
                onChange={(e) => {
                  setToYearId(e.target.value);
                  setRun(null);
                }}
              >
                <option value="">Choose the next year</option>
                {years
                  .filter((y) => y.id !== fromYearId)
                  .map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="promo-exam">Deciding exam (published)</Label>
              <select
                id="promo-exam"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={examId}
                onChange={(e) => {
                  setExamId(e.target.value);
                  setRun(null);
                }}
              >
                <option value="">Choose an exam</option>
                {exams.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {exams.length === 0 && fromYearId && (
            <p className="text-sm text-muted-foreground">
              No published exams in this year yet — publish an exam before previewing promotion.
            </p>
          )}
          {years.filter((y) => y.id !== fromYearId).length === 0 && (
            <p className="text-sm text-muted-foreground">
              There is no next academic year yet. Create the next year and its classes first (the
              promote target is the class one level above; repeaters stay in the same-level class).
            </p>
          )}
          <Button onClick={() => void handlePreview()} disabled={busy}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Preview promotion
          </Button>
        </CardContent>
      </Card>

      {rule && fromClass && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Promotion rule — {fromClass.name}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              The default is &ldquo;pass at 40% overall&rdquo;. Leave a field blank to disable that
              criterion.
            </p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="rule-min">Pass mark (%)</Label>
                <Input
                  id="rule-min"
                  type="number"
                  min={0}
                  max={100}
                  value={ruleDraft.minPercent}
                  onChange={(e) => setRuleDraft((p) => ({ ...p, minPercent: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rule-subject">Min per-subject (%)</Label>
                <Input
                  id="rule-subject"
                  type="number"
                  min={0}
                  max={100}
                  placeholder="Off (uses class pass marks)"
                  value={ruleDraft.minPerSubjectPercent}
                  onChange={(e) => setRuleDraft((p) => ({ ...p, minPerSubjectPercent: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rule-failed">Max failed subjects</Label>
                <Input
                  id="rule-failed"
                  type="number"
                  min={0}
                  max={50}
                  placeholder="Off (no limit)"
                  value={ruleDraft.maxFailedSubjects}
                  onChange={(e) => setRuleDraft((p) => ({ ...p, maxFailedSubjects: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rule-attendance">Required attendance (%)</Label>
                <Input
                  id="rule-attendance"
                  type="number"
                  min={0}
                  max={100}
                  placeholder="Off (not required)"
                  value={ruleDraft.requireAttendancePercent}
                  onChange={(e) => setRuleDraft((p) => ({ ...p, requireAttendancePercent: e.target.value }))}
                />
              </div>
            </div>
            <Button variant="outline" onClick={() => void handleSaveRule()} disabled={busy}>
              Save rule
            </Button>
          </CardContent>
        </Card>
      )}

      {run && (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-base">
              {run.fromClassName} ({run.fromYearName}) → {run.toClassName ?? 'Graduating'} ({run.toYearName}) —{' '}
              {run.examName}
            </CardTitle>
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-xs font-medium',
                run.status === 'PREVIEW' && 'bg-sky-100 text-sky-800 dark:bg-sky-900 dark:text-sky-200',
                run.status === 'CONFIRMED' && 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200',
                run.status === 'CANCELLED' && 'bg-muted text-muted-foreground',
              )}
            >
              {run.status}
            </span>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {run.promoteCount} promote • {run.repeatCount} repeat • {run.borderlineCount} borderline (within 5
              points of the pass mark, or exactly at the failed-subject limit).
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Student</th>
                    <th className="py-2 pr-3 font-medium">Overall</th>
                    <th className="py-2 pr-3 font-medium">Failed subjects</th>
                    <th className="py-2 pr-3 font-medium">Outcome</th>
                    <th className="py-2 pr-3 font-medium">To class</th>
                    <th className="py-2 font-medium">Reason / override</th>
                  </tr>
                </thead>
                <tbody>
                  {run.decisions.map((d) => (
                    <tr key={d.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <span className="font-medium">
                          {d.firstName} {d.lastName}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {d.admissionNo} • {d.sectionName}
                          {d.isBorderline && <span className="text-amber-600"> • Borderline</span>}
                        </span>
                      </td>
                      <td className="py-2 pr-3">
                        {d.overallPercent === null ? '—' : `${d.overallPercent}%`}
                        {d.grade ? ` (${d.grade})` : ''}
                      </td>
                      <td className="py-2 pr-3">{d.failedSubjects}</td>
                      <td className="py-2 pr-3">{PROMOTION_OUTCOME_LABELS[d.outcome]}</td>
                      <td className="py-2 pr-3">{d.toClassName ?? 'Graduating'}</td>
                      <td className="py-2">
                        <span className="block text-xs text-muted-foreground">{d.reason}</span>
                        {d.overrideReason && (
                          <span className="block text-xs">Override: {d.overrideReason}</span>
                        )}
                        {run.status === 'PREVIEW' && (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <select
                              aria-label={`Override outcome for ${d.firstName} ${d.lastName}`}
                              className="flex h-8 rounded-md border border-input bg-transparent px-2 py-1 text-xs shadow-sm"
                              value={overrides[d.id]?.outcome ?? (d.outcome === 'REPEAT' ? 'PROMOTE' : 'REPEAT')}
                              onChange={(e) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [d.id]: {
                                    outcome: e.target.value as 'PROMOTE' | 'REPEAT',
                                    reason: prev[d.id]?.reason ?? '',
                                  },
                                }))
                              }
                            >
                              <option value="PROMOTE">Promote</option>
                              <option value="REPEAT">Repeat</option>
                            </select>
                            <Input
                              className="h-8 w-56 text-xs"
                              placeholder="Override reason (required)"
                              value={overrides[d.id]?.reason ?? ''}
                              onChange={(e) =>
                                setOverrides((prev) => ({
                                  ...prev,
                                  [d.id]: {
                                    outcome: prev[d.id]?.outcome ?? (d.outcome === 'REPEAT' ? 'PROMOTE' : 'REPEAT'),
                                    reason: e.target.value,
                                  },
                                }))
                              }
                            />
                            <Button size="sm" variant="outline" onClick={() => void handleOverride(d.id)} disabled={busy}>
                              Override
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {run.status === 'PREVIEW' && (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void handleConfirm()} disabled={busy}>
                  Confirm promotion
                </Button>
                <Button variant="outline" onClick={() => void handleCancel()} disabled={busy}>
                  Cancel run
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {runs.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent runs</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {runs.map((r) => (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
                  <span>
                    {r.fromClassName} ({r.fromYearName}) → {r.toClassName ?? 'Graduating'} ({r.toYearName}) •{' '}
                    {r.examName} • {r.promoteCount} promote, {r.repeatCount} repeat
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">{r.status}</span>
                    <Button variant="outline" size="sm" onClick={() => void openRun(r.id)}>
                      Open
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
