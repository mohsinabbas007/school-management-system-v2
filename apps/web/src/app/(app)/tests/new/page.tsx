'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api-client';
import type { PublicClass, PublicSubject } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AlertTriangle } from 'lucide-react';

const selectClass =
  'flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm';

/** Create a test. Questions are picked on the detail page after the test is created — a test can only be published once it has at least one question. */
export default function NewTestPage() {
  const router = useRouter();
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const [years, setYears] = useState<{ id: string; name: string; terms: { id: string; name: string; sequence: number }[] }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [classId, setClassId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [academicYearId, setAcademicYearId] = useState('');
  const [termId, setTermId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [classList, subjectList, yearList] = await Promise.all([
          api.listClasses(),
          api.listSubjects(),
          api.listPromotionYears(),
        ]);
        setClasses(classList);
        setSubjects(subjectList);
        setYears(yearList);
        const current = yearList.find((y) => y.name === '2026-27') ?? yearList[0];
        if (current) setAcademicYearId(current.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load classes and subjects.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const terms = years.find((y) => y.id === academicYearId)?.terms ?? [];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const created = await api.createOnlineTest({
        title: title.trim(),
        instructions: instructions.trim() || undefined,
        classId,
        subjectId,
        termId: termId || undefined,
        durationMinutes,
        opensAt: new Date(opensAt).toISOString(),
        closesAt: new Date(closesAt).toISOString(),
        shuffleQuestions,
      });
      router.push(`/tests/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the test.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">New test</h1>
        <p className="text-sm text-muted-foreground">
          Create a draft test, then pick its questions from the question bank on the next screen.
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Test details</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1">
                <Label htmlFor="t-title">Title</Label>
                <Input id="t-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Grade 1 English — Weekly Quiz" required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="t-instructions">Instructions (optional)</Label>
                <textarea
                  id="t-instructions"
                  className="flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="What students should know before they start…"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="t-class">Class</Label>
                  <select id="t-class" className={selectClass} value={classId} onChange={(e) => setClassId(e.target.value)} required>
                    <option value="">Choose a class</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="t-subject">Subject</Label>
                  <select id="t-subject" className={selectClass} value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
                    <option value="">Choose a subject</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="t-year">Academic year</Label>
                  <select id="t-year" className={selectClass} value={academicYearId} onChange={(e) => { setAcademicYearId(e.target.value); setTermId(''); }} required>
                    {years.map((y) => (
                      <option key={y.id} value={y.id}>{y.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="t-term">Term (optional)</Label>
                  <select id="t-term" className={selectClass} value={termId} onChange={(e) => setTermId(e.target.value)}>
                    <option value="">No term</option>
                    {terms.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="t-duration">Duration (minutes)</Label>
                  <Input id="t-duration" type="number" min={1} max={480} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="t-shuffle">Question order</Label>
                  <div className="flex h-9 items-center gap-2 text-sm">
                    <input id="t-shuffle" type="checkbox" checked={shuffleQuestions} onChange={(e) => setShuffleQuestions(e.target.checked)} />
                    <span>Shuffle questions for each student</span>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="t-opens">Opens at</Label>
                  <Input id="t-opens" type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="t-closes">Closes at</Label>
                  <Input id="t-closes" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} required />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                The test opens and closes at these times. A student who starts late still only gets the duration above, and can never submit after the closing time.
              </p>
              <Button type="submit" disabled={saving}>{saving ? 'Creating…' : 'Create test'}</Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
