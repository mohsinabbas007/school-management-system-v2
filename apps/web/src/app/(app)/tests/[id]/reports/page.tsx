'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { api, ApiClientError } from '@/lib/api-client';
import type { TestClassReport, TestQuestionReport } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PrintButton } from '@/components/ui/print-button';
import { formatDateTime } from '@/lib/online-tests';
import { AlertTriangle, ArrowLeft } from 'lucide-react';

/** Test reports: class summary (average, distribution, per-student table) and question analysis (% correct, most missed). Printable. */
export default function TestReportsPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [classReport, setClassReport] = useState<TestClassReport | null>(null);
  const [questionReport, setQuestionReport] = useState<TestQuestionReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [classData, questionData] = await Promise.all([
        api.getOnlineTestClassReport(id),
        api.getOnlineTestQuestionReport(id),
      ]);
      setClassReport(classData);
      setQuestionReport(questionData);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the reports.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/tests/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Back to test
          </Link>
          <h1 className="text-2xl font-bold">Test reports</h1>
          {classReport && (
            <p className="text-sm text-muted-foreground">
              {classReport.testTitle} · {classReport.totalMarks} marks
            </p>
          )}
        </div>
        <PrintButton label="Print reports" />
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <p className="py-8 text-sm text-muted-foreground">Loading reports…</p>
      ) : classReport && questionReport ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardContent className="pt-6">
                <p className="text-xs text-muted-foreground">Participants</p>
                <p className="text-3xl font-bold">{classReport.participants}</p>
                <p className="text-xs text-muted-foreground">
                  {classReport.submitted} submitted · {classReport.expired} expired · {classReport.inProgress} in progress
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="text-xs text-muted-foreground">Average score</p>
                <p className="text-3xl font-bold">{classReport.averageScore} / {classReport.totalMarks}</p>
                <p className="text-xs text-muted-foreground">{classReport.averagePercent}%</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="text-xs text-muted-foreground">Highest</p>
                <p className="text-3xl font-bold">{classReport.highestScore}</p>
                <p className="text-xs text-muted-foreground">Lowest {classReport.lowestScore}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="text-xs text-muted-foreground">Awaiting manual marking</p>
                <p className="text-3xl font-bold">{questionReport.questions.reduce((n, q) => n + q.pendingManual, 0)}</p>
                <p className="text-xs text-muted-foreground">short answers awaiting a mark</p>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Score distribution</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {classReport.distribution.map((band) => (
                  <div key={band.band} className="flex items-center gap-3 text-sm">
                    <span className="w-16 text-muted-foreground">{band.band}</span>
                    <div className="h-4 flex-1 overflow-hidden rounded bg-muted">
                      <div
                        className="h-full bg-primary"
                        style={{ width: `${classReport.participants > 0 ? (band.count / classReport.participants) * 100 : 0}%` }}
                      />
                    </div>
                    <span className="w-24 text-right">{band.count} student{band.count === 1 ? '' : 's'}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Per-student results</CardTitle>
            </CardHeader>
            <CardContent>
              {classReport.students.length === 0 ? (
                <p className="text-sm text-muted-foreground">No attempts yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-muted-foreground">
                        <th className="py-2 pr-2 font-medium">Student</th>
                        <th className="py-2 pr-2 font-medium">Status</th>
                        <th className="py-2 pr-2 font-medium">Score</th>
                        <th className="py-2 pr-2 font-medium">Percent</th>
                        <th className="py-2 font-medium">Submitted</th>
                      </tr>
                    </thead>
                    <tbody>
                      {classReport.students.map((row) => (
                        <tr key={row.studentId} className="border-b last:border-0">
                          <td className="py-2 pr-2 font-medium">{row.studentName} ({row.admissionNo})</td>
                          <td className="py-2 pr-2 text-muted-foreground">{row.status === 'SUBMITTED' ? 'Submitted' : row.status === 'EXPIRED' ? 'Time expired' : 'In progress'}</td>
                          <td className="py-2 pr-2">{row.score} / {row.maxScore}</td>
                          <td className="py-2 pr-2">{row.percent}%</td>
                          <td className="py-2 text-muted-foreground">{row.submittedAt ? formatDateTime(row.submittedAt) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Question analysis</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {questionReport.questions.length === 0 ? (
                <p className="text-sm text-muted-foreground">No questions in this test.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-left text-muted-foreground">
                          <th className="py-2 pr-2 font-medium">#</th>
                          <th className="py-2 pr-2 font-medium">Question</th>
                          <th className="py-2 pr-2 font-medium">Type</th>
                          <th className="py-2 pr-2 font-medium">Marks</th>
                          <th className="py-2 pr-2 font-medium">Attempted</th>
                          <th className="py-2 pr-2 font-medium">Correct</th>
                          <th className="py-2 pr-2 font-medium">% correct</th>
                          <th className="py-2 pr-2 font-medium">Avg marks</th>
                        </tr>
                      </thead>
                      <tbody>
                        {questionReport.questions.map((q) => (
                          <tr key={q.questionId} className="border-b last:border-0">
                            <td className="py-2 pr-2">{q.sequence}</td>
                            <td className="py-2 pr-2 font-medium">{q.prompt}</td>
                            <td className="py-2 pr-2 text-muted-foreground">{q.type === 'MCQ' ? 'Multiple choice' : q.type === 'TRUE_FALSE' ? 'True / False' : 'Short answer'}</td>
                            <td className="py-2 pr-2">{q.marks}</td>
                            <td className="py-2 pr-2">{q.answered}</td>
                            <td className="py-2 pr-2">{q.correct}</td>
                            <td className="py-2 pr-2">{q.percentCorrect === null ? '—' : `${q.percentCorrect}%`}</td>
                            <td className="py-2 pr-2">{q.averageMarks === null ? '—' : q.averageMarks}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {questionReport.mostMissed.length > 0 && (
                    <div>
                      <h3 className="font-semibold">Most-missed questions</h3>
                      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                        {questionReport.mostMissed.map((q) => (
                          <li key={q.questionId}>
                            Q{q.sequence}: {q.prompt} — {q.percentCorrect === null ? 'not auto-marked' : `${q.percentCorrect}% correct`} ({q.correct}/{q.answered})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
