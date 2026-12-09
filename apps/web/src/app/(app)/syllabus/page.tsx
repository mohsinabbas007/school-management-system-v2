'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Paginated, PublicClass, PublicSubject, PublicSyllabus } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { ProgressBar } from '@/components/syllabus/progress-bar';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const PAGE_SIZE = 20;

interface YearOption {
  id: string;
  name: string;
  isCurrent: boolean;
  terms: { id: string; name: string; sequence: number }[];
}

export default function SyllabusPage() {
  const { user } = useAuth();
  const canManage =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'TEACHER';
  const { confirm, dialog } = useConfirm();

  /** Phase 4 — row actions: deleting a syllabus removes its topics and attachments (draft content, no student records). */
  async function handleDelete(s: PublicSyllabus) {
    const ok = await confirm({
      title: `Delete syllabus “${s.title}”?`,
      description: 'Its topics and attachments are removed. No student marks or results are affected.',
      confirmLabel: 'Delete syllabus',
      variant: 'destructive',
    });
    if (!ok) return;
    setNotice(null);
    try {
      await api.deleteSyllabus(s.id);
      setNotice({ kind: 'success', message: `Syllabus “${s.title}” has been deleted.` });
      void load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not delete the syllabus.',
      });
    }
  }

  const [syllabi, setSyllabi] = useState<PublicSyllabus[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const [years, setYears] = useState<YearOption[]>([]);

  const [classFilter, setClassFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [termFilter, setTermFilter] = useState('');
  const [search, setSearch] = useState('');

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result: Paginated<PublicSyllabus> = await api.listSyllabi({
        classId: classFilter || undefined,
        subjectId: subjectFilter || undefined,
        termId: termFilter || undefined,
        search: search || undefined,
        page,
        pageSize: PAGE_SIZE,
        sort: 'createdAt',
        order: 'desc',
      });
      setSyllabi(result.data);
      setTotal(result.meta.total);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load syllabi.',
      });
    } finally {
      setLoading(false);
    }
  }, [classFilter, subjectFilter, termFilter, search, page]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
    api.listSubjects().then(setSubjects).catch(() => undefined);
    api.listPromotionYears().then(setYears).catch(() => undefined);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function resetFilters() {
    setClassFilter('');
    setSubjectFilter('');
    setTermFilter('');
    setSearch('');
    setPage(1);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Syllabus"
        description="One syllabus per class, subject and term, with topic completion tracking."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link href="/syllabus/progress">Progress overview</Link>
            </Button>
            {canManage && (
              <Button asChild>
                <Link href="/syllabus/new">
                  <Plus className="size-4" /> New syllabus
                </Link>
              </Button>
            )}
          </>
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertTriangle className="size-4" />
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Syllabi</CardTitle>
          <CardDescription>
            {total} {total === 1 ? 'syllabus' : 'syllabi'}
            {user?.role === 'TEACHER' ? ' in your classes' : ''}
            {user?.role === 'STUDENT' || user?.role === 'PARENT' ? ' for your classes' : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="syllabus-class-filter">Class</Label>
              <select
                id="syllabus-class-filter"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={classFilter}
                onChange={(e) => {
                  setClassFilter(e.target.value);
                  setPage(1);
                }}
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
              <Label htmlFor="syllabus-subject-filter">Subject</Label>
              <select
                id="syllabus-subject-filter"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={subjectFilter}
                onChange={(e) => {
                  setSubjectFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="syllabus-term-filter">Term</Label>
              <select
                id="syllabus-term-filter"
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={termFilter}
                onChange={(e) => {
                  setTermFilter(e.target.value);
                  setPage(1);
                }}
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
            <div className="space-y-1">
              <Label htmlFor="syllabus-search">Search</Label>
              <Input
                id="syllabus-search"
                placeholder="Search by title"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
          {(classFilter || subjectFilter || termFilter || search) && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              Clear filters
            </Button>
          )}

          {loading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading syllabi…
            </p>
          ) : syllabi.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No syllabi yet. {canManage ? 'Create the first one for a class, subject and term.' : ''}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">Title</th>
                    <th className="py-2 pr-2 font-medium">Class</th>
                    <th className="py-2 pr-2 font-medium">Subject</th>
                    <th className="py-2 pr-2 font-medium">Term</th>
                    <th className="py-2 pr-2 font-medium">Completion</th>
                    <th className="py-2 text-right font-medium print-hidden-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {syllabi.map((s) => (
                    <tr key={s.id} className="border-b last:border-0 hover:bg-muted/50">
                      <td className="py-2 pr-2">
                        <Link href={`/syllabus/${s.id}`} className="font-medium text-accent hover:underline">
                          {s.title}
                        </Link>
                      </td>
                      <td className="py-2 pr-2">{s.className}</td>
                      <td className="py-2 pr-2">
                        {s.subjectName} <span className="text-muted-foreground">({s.subjectCode})</span>
                      </td>
                      <td className="py-2 pr-2">
                        {s.termName} <span className="text-muted-foreground">({s.academicYearName})</span>
                      </td>
                      <td className="py-2 pr-2">
                        <div className="w-44">
                          <ProgressBar
                            percent={s.progress.percent}
                            label={`${s.title} completion ${s.progress.percent}% (${s.progress.completedTopics} of ${s.progress.totalTopics} topics done)`}
                          />
                          <span className="text-xs text-muted-foreground">
                            {s.progress.completedTopics}/{s.progress.totalTopics} topics
                          </span>
                        </div>
                      </td>
                      <td className="print-hidden-col py-2">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/syllabus/${s.id}`}>View</Link>
                          </Button>
                          {canManage && (
                            <>
                              <Button asChild variant="ghost" size="sm">
                                <Link href={`/syllabus/${s.id}/edit`}>
                                  <Pencil className="size-4" /> Edit
                                </Link>
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => void handleDelete(s)}>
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
          )}

          {totalPages > 1 && (
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Previous
              </Button>
              <span className={cn('text-sm text-muted-foreground')}>
                Page {page} of {totalPages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                Next
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      {dialog}
    </div>
  );
}
