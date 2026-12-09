'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { ClassSubjectProgress, PublicClass } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { ProgressBar } from '@/components/syllabus/progress-bar';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';

interface YearOption {
  id: string;
  name: string;
  isCurrent: boolean;
  terms: { id: string; name: string; sequence: number }[];
}

export default function SyllabusProgressPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState<ClassSubjectProgress[]>([]);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [years, setYears] = useState<YearOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [classFilter, setClassFilter] = useState('');
  const [termFilter, setTermFilter] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(
        await api.getSyllabusProgress({
          classId: classFilter || undefined,
          termId: termFilter || undefined,
        }),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the progress overview.');
    } finally {
      setLoading(false);
    }
  }, [classFilter, termFilter]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
    api.listPromotionYears().then((y) => {
      setYears(y);
      const current = y.find((year) => year.isCurrent);
      const currentTerm = current?.terms.find((t) => t.sequence === 2) ?? current?.terms[0];
      if (currentTerm) setTermFilter(currentTerm.id);
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const selectedTerm = years.flatMap((y) => y.terms).find((t) => t.id === termFilter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Syllabus progress</h1>
          <p className="text-sm text-muted-foreground">
            Completion by class and subject. Rows without a syllabus are shown so missing work is visible.
          </p>
        </div>
        <Button variant="outline" asChild>
          <Link href="/syllabus">All syllabi</Link>
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            Progress{selectedTerm ? ` — ${selectedTerm.name}` : ''}
          </CardTitle>
          <CardDescription>
            {rows.length} class-subject {rows.length === 1 ? 'row' : 'rows'}
            {user?.role === 'TEACHER' ? ' in your classes' : ''}
            {user?.role === 'STUDENT' || user?.role === 'PARENT' ? ' for your classes' : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="progress-class-filter">Class</Label>
              <select
                id="progress-class-filter"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
              >
                <option value="">All classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="progress-term-filter">Term</Label>
              <select
                id="progress-term-filter"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={termFilter}
                onChange={(e) => setTermFilter(e.target.value)}
              >
                <option value="">All terms</option>
                {years.map((y) => (
                  <optgroup key={y.id} label={y.name}>
                    {y.terms.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading progress…
            </p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No class-subject rows for these filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">Class</th>
                    <th className="py-2 pr-2 font-medium">Subject</th>
                    <th className="py-2 pr-2 font-medium">Topics</th>
                    <th className="py-2 pr-2 font-medium">Completion</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={`${r.classId}-${r.subjectId}-${r.syllabusId ?? 'none'}`} className="border-b last:border-0 hover:bg-muted/50">
                      <td className="py-2 pr-2">{r.className}</td>
                      <td className="py-2 pr-2">
                        {r.subjectName} <span className="text-muted-foreground">({r.subjectCode})</span>
                      </td>
                      <td className="py-2 pr-2">
                        {r.syllabusId ? (
                          <Link href={`/syllabus/${r.syllabusId}`} className="text-accent hover:underline">
                            {r.completedTopics}/{r.totalTopics} done
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">No syllabus yet</span>
                        )}
                      </td>
                      <td className="py-2 pr-2">
                        <div className="w-44">
                          <ProgressBar
                            percent={r.percent}
                            label={`${r.className} ${r.subjectName} completion ${r.percent}% (${r.completedTopics} of ${r.totalTopics} topics done)`}
                          />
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
    </div>
  );
}
