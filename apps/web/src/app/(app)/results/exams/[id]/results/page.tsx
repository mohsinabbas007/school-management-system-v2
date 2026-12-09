'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { type ClassResults, type PublicClass, type PublicExam } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';

export default function ClassResultsPage() {
  const params = useParams<{ id: string }>();
  const examId = params.id;

  const [exam, setExam] = useState<PublicExam | null>(null);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [results, setResults] = useState<ClassResults | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedClass = classes.find((c) => c.id === classId);
  const sections = selectedClass?.sections ?? [];

  useEffect(() => {
    (async () => {
      try {
        const [examData, classList] = await Promise.all([api.getExam(examId), api.listClasses()]);
        setExam(examData);
        setClasses(classList);
      } catch (err) {
        setNotice(err instanceof ApiClientError ? err.message : 'Could not load the exam.');
      } finally {
        setLoading(false);
      }
    })();
  }, [examId]);

  const loadResults = useCallback(async () => {
    if (!classId) {
      setResults(null);
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      setResults(
        await api.getClassResults(examId, { classId, sectionId: sectionId || undefined }),
      );
    } catch (err) {
      setResults(null);
      setNotice(err instanceof ApiClientError ? err.message : 'Could not load results.');
    } finally {
      setLoading(false);
    }
  }, [examId, classId, sectionId]);

  useEffect(() => {
    void loadResults();
  }, [loadResults]);

  const subjectColumns = results?.results[0]?.subjects ?? [];

  if (loading && !exam) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading results" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href={`/results/exams/${examId}`} className="text-sm text-primary hover:underline">
          ← Back to {exam?.name ?? 'exam'}
        </Link>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">Class results</h2>
        <p className="text-muted-foreground">
          {exam?.name} — rankings use standard competition ranking (1, 2, 2, 4); ties are broken by
          core-subject marks, then admission number.
        </p>
      </div>

      {notice && (
        <Alert variant="destructive">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="flex flex-wrap items-end gap-4 pt-6">
          <div className="space-y-1">
            <Label htmlFor="results-class">Class</Label>
            <select
              id="results-class"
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
            <Label htmlFor="results-section">Section</Label>
            <select
              id="results-section"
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
        </CardContent>
      </Card>

      {results && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">Class average</p>
                <p className="text-2xl font-semibold">{results.averagePercent ?? '—'}%</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">Passed (≥ 40%)</p>
                <p className="text-2xl font-semibold text-emerald-600">{results.passCount}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="text-sm text-muted-foreground">Failed</p>
                <p className="text-2xl font-semibold text-red-600">{results.failCount}</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {results.className} — {results.results.length} result{results.results.length === 1 ? '' : 's'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {results.results.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  No results yet — enter marks for this class first.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Rank</th>
                        <th className="py-2 pr-3 font-medium">Student</th>
                        {subjectColumns.map((s) => (
                          <th key={s.subjectId} className="py-2 pr-3 font-medium">
                            {s.subjectCode}
                          </th>
                        ))}
                        <th className="py-2 pr-3 font-medium">Total</th>
                        <th className="py-2 pr-3 font-medium">%</th>
                        <th className="py-2 pr-3 font-medium">Grade</th>
                        <th className="py-2 font-medium">Report card</th>
                      </tr>
                    </thead>
                    <tbody>
                      {results.results.map((row) => (
                        <tr key={row.id} className="border-b last:border-0">
                          <td className="py-2 pr-3 font-semibold">{row.positionInClass ?? '—'}</td>
                          <td className="py-2 pr-3">
                            <span className="font-medium">
                              {row.firstName} {row.lastName}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {row.admissionNo} • {row.sectionName}
                              {row.rollNo !== null ? ` • Roll ${row.rollNo}` : ''}
                            </span>
                          </td>
                          {row.subjects.map((s) => (
                            <td key={s.subjectId} className="py-2 pr-3">
                              {s.isAbsent ? 'Abs' : (s.marksObtained ?? '—')}
                              <span className="text-xs text-muted-foreground">/{s.maxMarks}</span>
                            </td>
                          ))}
                          <td className="py-2 pr-3">
                            {row.totalObtained}/{row.totalMax}
                          </td>
                          <td className="py-2 pr-3">{row.percent}%</td>
                          <td className="py-2 pr-3 font-semibold">{row.grade}</td>
                          <td className="py-2">
                            <Link href={`/results/students/${row.studentId}?examId=${examId}`}>
                              <Button variant="outline" size="sm">
                                View
                              </Button>
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
