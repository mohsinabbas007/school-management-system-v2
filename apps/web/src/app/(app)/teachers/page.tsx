'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  TEACHER_STATUSES,
  TEACHER_STATUS_LABELS,
  type Paginated,
  type PublicClass,
  type PublicSubject,
  type PublicTeacher,
  type TeacherStatus,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { teacherStatusClasses } from '@/lib/teachers';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function TeachersPage() {
  const { user } = useAuth();
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const [teachers, setTeachers] = useState<PublicTeacher[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<TeacherStatus | ''>('');

  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const { confirm, dialog } = useConfirm();

  /** Phase 4 — row actions: soft-delete only, history is kept. */
  async function handleDelete(t: PublicTeacher) {
    const ok = await confirm({
      title: `Remove ${t.firstName} ${t.lastName}?`,
      description:
        'The profile leaves rosters and payroll. Payslips, attendance and leave history are kept. The login is untouched — deactivate it separately in Users.',
      confirmLabel: 'Remove teacher',
      variant: 'destructive',
    });
    if (!ok) return;
    setNotice(null);
    try {
      await api.deleteTeacher(t.id);
      setNotice({ kind: 'success', message: `${t.firstName} ${t.lastName} has been removed.` });
      void loadTeachers();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not remove the teacher.',
      });
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / 20));

  const loadTeachers = useCallback(async () => {
    setLoading(true);
    try {
      const result: Paginated<PublicTeacher> = await api.listTeachers({
        page,
        pageSize: 20,
        q: search || undefined,
        classId: classFilter || undefined,
        subjectId: subjectFilter || undefined,
        status: statusFilter || undefined,
      });
      setTeachers(result.data);
      setTotal(result.meta.total);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load teachers.',
      });
    } finally {
      setLoading(false);
    }
  }, [page, search, classFilter, subjectFilter, statusFilter]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
    api.listSubjects().then(setSubjects).catch(() => undefined);
  }, []);

  useEffect(() => {
    void loadTeachers();
  }, [loadTeachers]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Teachers"
        description="Profiles, qualifications and assignments. Salaries and payroll live under Payroll."
        actions={
          canManage ? (
            <Button asChild>
              <Link href="/teachers/new">
                <Plus className="mr-2 size-4" /> Add teacher
              </Link>
            </Button>
          ) : undefined
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>All teachers</CardTitle>
          <CardDescription>
            {total} teacher{total === 1 ? '' : 's'}
            {user?.role === 'TEACHER' ? ' — you see only your own profile.' : '.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="search">Search</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                <Input
                  id="search"
                  className="pl-8"
                  placeholder="Name, employee no, email"
                  value={search}
                  onChange={(e) => {
                    setPage(1);
                    setSearch(e.target.value);
                  }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="class">Class</Label>
              <select
                id="class"
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={classFilter}
                onChange={(e) => {
                  setPage(1);
                  setClassFilter(e.target.value);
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
            <div className="space-y-1.5">
              <Label htmlFor="subject">Subject</Label>
              <select
                id="subject"
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={subjectFilter}
                onChange={(e) => {
                  setPage(1);
                  setSubjectFilter(e.target.value);
                }}
              >
                <option value="">All subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="status">Status</Label>
              <select
                id="status"
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={statusFilter}
                onChange={(e) => {
                  setPage(1);
                  setStatusFilter(e.target.value as TeacherStatus | '');
                }}
              >
                <option value="">All statuses</option>
                {TEACHER_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {TEACHER_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading teachers…
            </p>
          ) : teachers.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No teachers match these filters.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Teacher</th>
                    <th className="py-2 pr-3 font-medium">Employee no</th>
                    <th className="py-2 pr-3 font-medium">Designation</th>
                    <th className="py-2 pr-3 font-medium">Classes</th>
                    <th className="py-2 pr-3 font-medium">Subjects</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 pr-3 text-right font-medium print-hidden-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {teachers.map((t) => (
                    <tr key={t.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <Link href={`/teachers/${t.id}`} className="font-medium text-primary hover:underline">
                          {t.firstName} {t.lastName}
                        </Link>
                        <div className="text-xs text-muted-foreground">{t.email}</div>
                      </td>
                      <td className="py-2 pr-3">{t.employeeNo}</td>
                      <td className="py-2 pr-3">{t.designation}</td>
                      <td className="py-2 pr-3">{t.classNames.join(', ') || '—'}</td>
                      <td className="py-2 pr-3">{t.subjectNames.join(', ') || '—'}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={cn(
                            'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                            teacherStatusClasses(t.status),
                          )}
                        >
                          {TEACHER_STATUS_LABELS[t.status]}
                        </span>
                      </td>
                      <td className="print-hidden-col py-2 pr-3">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/teachers/${t.id}`}>View</Link>
                          </Button>
                          {canManage && (
                            <>
                              <Button asChild variant="ghost" size="sm">
                                <Link href={`/teachers/${t.id}?edit=1`}>
                                  <Pencil className="size-4" /> Edit
                                </Link>
                              </Button>
                              {t.status !== 'LEFT' && (
                                <Button variant="ghost" size="sm" onClick={() => void handleDelete(t)}>
                                  <Trash2 className="size-4" /> Remove
                                </Button>
                              )}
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
            <div className="flex items-center justify-between pt-2">
              <p className="text-sm text-muted-foreground">
                Page {page} of {totalPages}
              </p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-3">
        <Button variant="outline" asChild>
          <Link href="/teachers/attendance">Staff attendance</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/teachers/leave">Leave requests</Link>
        </Button>
        <Button variant="outline" asChild>
          <Link href="/teachers/payroll">Payroll</Link>
        </Button>
      </div>
      {dialog}
    </div>
  );
}
