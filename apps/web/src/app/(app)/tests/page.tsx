'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';
import type { PublicClass, PublicOnlineTest, PublicSubject } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { formatDateTime, onlineTestStatusClasses, testAttemptStatusClasses } from '@/lib/online-tests';
import { AlertTriangle, ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react';

const selectClass =
  'flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm';

const isStaff = (role: string | undefined) =>
  role === 'SUPER_ADMIN' || role === 'ADMIN' || role === 'TEACHER';

/** Tests list. Staff see every test in scope; students see the tests assigned to their class with their own attempt state. */
export default function TestsListPage() {
  const { user } = useAuth();
  const router = useRouter();
  const [tests, setTests] = useState<PublicOnlineTest[]>([]);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [startingId, setStartingId] = useState<string | null>(null);
  const pageSize = 20;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [result, classList, subjectList] = await Promise.all([
        api.listOnlineTests({
          search: search || undefined,
          classId: classFilter || undefined,
          subjectId: subjectFilter || undefined,
          status: (statusFilter || undefined) as PublicOnlineTest['status'] | undefined,
          sort: 'createdAt',
          order: 'desc',
          page,
          pageSize,
        }),
        api.listClasses(),
        api.listSubjects(),
      ]);
      setTests(result.data);
      setTotal(result.meta.total);
      setClasses(classList);
      setSubjects(subjectList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the tests.');
    } finally {
      setLoading(false);
    }
  }, [search, classFilter, subjectFilter, statusFilter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleStart(test: PublicOnlineTest) {
    setStartingId(test.id);
    setError(null);
    try {
      const take = await api.startOnlineTestAttempt(test.id);
      router.push(`/tests/attempts/${take.attemptId}/take`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not start the test.');
    } finally {
      setStartingId(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const staff = isStaff(user?.role);
  const student = user?.role === 'STUDENT';
  const { confirm, dialog } = useConfirm();

  /** Phase 4 — row actions: only DRAFT tests can be deleted (published tests keep their attempts). */
  async function handleDelete(t: PublicOnlineTest) {
    const ok = await confirm({
      title: `Delete test “${t.title}”?`,
      description: 'A draft test has no attempts yet, so deleting it loses nothing. Published tests cannot be deleted.',
      confirmLabel: 'Delete test',
      variant: 'destructive',
    });
    if (!ok) return;
    setError(null);
    try {
      await api.deleteOnlineTest(t.id);
      void load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not delete the test.');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Online Tests"
        description={
          staff
            ? 'Timed tests from the question bank. The clock is enforced on the server — the on-screen timer is only a display.'
            : 'Tests assigned to your class. Answers save as you go, so a dropped connection does not lose your work.'
        }
        actions={
          staff ? (
            <>
              <Link href="/tests/questions">
                <Button variant="outline">
                  <ClipboardList className="mr-2 size-4" /> Question bank
                </Button>
              </Link>
              <Link href="/tests/new">
                <Button>
                  <Plus className="mr-2 size-4" /> New test
                </Button>
              </Link>
            </>
          ) : undefined
        }
      />

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1 space-y-1">
              <Label htmlFor="t-search">Search</Label>
              <Input id="t-search" placeholder="Test title…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="t-class-filter">Class</Label>
              <select id="t-class-filter" className={selectClass} value={classFilter} onChange={(e) => { setClassFilter(e.target.value); setPage(1); }}>
                <option value="">All classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="t-subject-filter">Subject</Label>
              <select id="t-subject-filter" className={selectClass} value={subjectFilter} onChange={(e) => { setSubjectFilter(e.target.value); setPage(1); }}>
                <option value="">All subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="t-status-filter">Status</Label>
              <select id="t-status-filter" className={selectClass} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                <option value="">All statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="ACTIVE">Active</option>
                <option value="CLOSED">Closed</option>
              </select>
            </div>
          </div>

          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading tests…</p>
          ) : tests.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {staff ? 'No tests yet. Create one from the question bank.' : 'No tests assigned to your class yet.'}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-2 font-medium">Test</th>
                      <th className="py-2 pr-2 font-medium">Class / Subject</th>
                      <th className="py-2 pr-2 font-medium">Window</th>
                      <th className="py-2 pr-2 font-medium">Duration</th>
                      <th className="py-2 pr-2 font-medium">Marks</th>
                      <th className="py-2 pr-2 font-medium">Status</th>
                      {staff && <th className="py-2 pr-2 font-medium">Attempts</th>}
                      {student && <th className="py-2 pr-2 font-medium">My attempt</th>}
                      <th className="py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {tests.map((t) => (
                      <tr key={t.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 font-medium">
                          <Link href={`/tests/${t.id}`} className="hover:underline">{t.title}</Link>
                        </td>
                        <td className="py-2 pr-2 text-muted-foreground">{t.className} · {t.subjectName}</td>
                        <td className="py-2 pr-2 text-muted-foreground">
                          {formatDateTime(t.opensAt)} — {formatDateTime(t.closesAt)}
                        </td>
                        <td className="py-2 pr-2">{t.durationMinutes} min</td>
                        <td className="py-2 pr-2">{t.totalMarks} ({t.questionCount} q)</td>
                        <td className="py-2 pr-2">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${onlineTestStatusClasses(t.effectiveStatus)}`}>
                            {t.effectiveStatus}
                          </span>
                          {t.pendingManualCount > 0 && staff && (
                            <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">
                              {t.pendingManualCount} to mark
                            </span>
                          )}
                        </td>
                        {staff && <td className="py-2 pr-2">{t.attemptCount}</td>}
                        {student && (
                          <td className="py-2 pr-2">
                            {t.myAttempt ? (
                              <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${testAttemptStatusClasses(t.myAttempt.status)}`}>
                                {t.myAttempt.status === 'SUBMITTED'
                                  ? `Submitted ${t.myAttempt.score}/${t.myAttempt.maxScore}`
                                  : t.myAttempt.status === 'EXPIRED'
                                    ? `Expired ${t.myAttempt.score}/${t.myAttempt.maxScore}`
                                    : 'In progress'}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">Not started</span>
                            )}
                          </td>
                        )}
                        <td className="py-2">
                          <div className="flex justify-end gap-1">
                            {student && t.isOpenNow && !t.myAttempt && (
                              <Button size="sm" disabled={startingId === t.id} onClick={() => void handleStart(t)}>
                                {startingId === t.id ? 'Starting…' : 'Start test'}
                              </Button>
                            )}
                            {student && t.myAttempt?.status === 'IN_PROGRESS' && (
                              <Link href={`/tests/attempts/${t.myAttempt.id}/take`}>
                                <Button size="sm">Continue</Button>
                              </Link>
                            )}
                            {student && t.myAttempt && t.myAttempt.status !== 'IN_PROGRESS' && (
                              <Link href={`/tests/attempts/${t.myAttempt.id}`}>
                                <Button size="sm" variant="outline">View result</Button>
                              </Link>
                            )}
                            {staff && (
                              <Link href={`/tests/${t.id}/reports`}>
                                <Button size="sm" variant="outline">Reports</Button>
                              </Link>
                            )}
                            {staff && t.effectiveStatus === 'DRAFT' && (
                              <>
                                <Button asChild size="sm" variant="ghost">
                                  <Link href={`/tests/${t.id}`}>
                                    <Pencil className="size-4" /> Edit
                                  </Link>
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => void handleDelete(t)}>
                                  <Trash2 className="size-4" /> Delete
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span>{total} test{total === 1 ? '' : 's'}</span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                  <span>Page {page} of {totalPages}</span>
                  <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      {dialog}
    </div>
  );
}
