'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Download, Loader2, Pencil, Plus, Search, Upload, UserCheck, UserX } from 'lucide-react';
import {
  BLOOD_GROUP_LABELS,
  GENDER_LABELS,
  STUDENT_STATUSES,
  STUDENT_STATUS_LABELS,
  type Gender,
  type PublicClass,
  type PublicStudent,
  type StudentStatus,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 20;

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function StudentsPage() {
  const { user } = useAuth();
  const [students, setStudents] = useState<PublicStudent[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<StudentStatus | ''>('');
  const [genderFilter, setGenderFilter] = useState<Gender | ''>('');
  const [sort, setSort] = useState<'lastName' | 'firstName' | 'admissionNo' | 'admissionDate' | 'createdAt'>('lastName');
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const canExport = canManage || user?.role === 'ACCOUNTANT' || user?.role === 'TEACHER';
  const { confirm, dialog } = useConfirm();

  /** Phase 4 — row actions: deactivation is the delete-equivalent for students (records are never hard-deleted). */
  async function handleToggleActive(s: PublicStudent) {
    const reactivating = s.status !== 'ACTIVE';
    const ok = await confirm({
      title: reactivating
        ? `Reactivate ${s.firstName} ${s.lastName}?`
        : `Deactivate ${s.firstName} ${s.lastName}?`,
      description: reactivating
        ? 'The student returns to active enrolments.'
        : 'The student leaves active enrolments. Their attendance, fees and results history is kept.',
      confirmLabel: reactivating ? 'Reactivate' : 'Deactivate',
      variant: reactivating ? 'default' : 'destructive',
    });
    if (!ok) return;
    setNotice(null);
    try {
      if (reactivating) {
        await api.reactivateStudent(s.id);
        setNotice({ kind: 'success', message: `${s.firstName} ${s.lastName} has been reactivated.` });
      } else {
        await api.deactivateStudent(s.id);
        setNotice({ kind: 'success', message: `${s.firstName} ${s.lastName} has been deactivated.` });
      }
      void load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update the student.',
      });
    }
  }
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectedClass = classes.find((c) => c.id === classFilter);
  const sections = selectedClass?.sections ?? [];

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listStudents({
        page,
        pageSize: PAGE_SIZE,
        search: search.trim() || undefined,
        classId: classFilter || undefined,
        sectionId: sectionFilter || undefined,
        status: statusFilter || undefined,
        gender: genderFilter || undefined,
        sort,
        order,
      });
      setStudents(result.data);
      setTotal(result.meta.total);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load students.',
      });
    } finally {
      setLoading(false);
    }
  }, [page, search, classFilter, sectionFilter, statusFilter, genderFilter, sort, order]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
  }, []);

  function applyFilters(e: React.FormEvent) {
    e.preventDefault();
    setPage(1);
    void load();
  }

  async function handleExport(format: 'xlsx' | 'csv') {
    setExporting(true);
    setNotice(null);
    try {
      const file = await api.downloadStudentExport({
        search: search.trim() || undefined,
        classId: classFilter || undefined,
        sectionId: sectionFilter || undefined,
        status: statusFilter || undefined,
        gender: genderFilter || undefined,
        sort,
        order,
        format,
      });
      ApiClient.saveFile(file);
      setNotice({ kind: 'success', message: `Exported ${total} student${total === 1 ? '' : 's'} (${format.toUpperCase()}).` });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not export students.',
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Students"
        description={`${total} student${total === 1 ? '' : 's'}${user?.role === 'TEACHER' ? ' in your classes' : ''}${user?.role === 'PARENT' ? ' (your children)' : ''} · search, filter, sort and export.`}
        actions={
          <>
            {canExport && (
              <>
                <Button variant="outline" disabled={exporting} onClick={() => void handleExport('xlsx')}>
                  {exporting ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                  Export Excel
                </Button>
                <Button variant="outline" disabled={exporting} onClick={() => void handleExport('csv')}>
                  <Download className="size-4" /> Export CSV
                </Button>
              </>
            )}
            {canManage && (
              <>
                <Link href="/students/import">
                  <Button variant="outline">
                    <Upload className="size-4" /> Import
                  </Button>
                </Link>
                <Link href="/students/new">
                  <Button>
                    <Plus className="size-4" /> Admit student
                  </Button>
                </Link>
              </>
            )}
          </>
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>All students</CardTitle>
          <CardDescription>Search by name, admission number, email or phone.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={applyFilters} className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1 space-y-1">
              <Label htmlFor="student-search">Search</Label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="student-search"
                  className="pl-9"
                  placeholder="Name, admission no, email, phone…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="class-filter">Class</Label>
              <select
                id="class-filter"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={classFilter}
                onChange={(e) => { setClassFilter(e.target.value); setSectionFilter(''); setPage(1); }}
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
              <Label htmlFor="section-filter">Section</Label>
              <select
                id="section-filter"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={sectionFilter}
                disabled={!classFilter}
                onChange={(e) => { setSectionFilter(e.target.value); setPage(1); }}
              >
                <option value="">All sections</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="status-filter">Status</Label>
              <select
                id="status-filter"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value as StudentStatus | ''); setPage(1); }}
              >
                <option value="">All statuses</option>
                {STUDENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STUDENT_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="gender-filter">Gender</Label>
              <select
                id="gender-filter"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={genderFilter}
                onChange={(e) => { setGenderFilter(e.target.value as Gender | ''); setPage(1); }}
              >
                <option value="">All</option>
                {(['MALE', 'FEMALE', 'OTHER'] as const).map((g) => (
                  <option key={g} value={g}>
                    {GENDER_LABELS[g]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sort-field">Sort by</Label>
              <select
                id="sort-field"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={sort}
                onChange={(e) => setSort(e.target.value as typeof sort)}
              >
                <option value="lastName">Last name</option>
                <option value="firstName">First name</option>
                <option value="admissionNo">Admission no</option>
                <option value="admissionDate">Admission date</option>
                <option value="createdAt">Recently added</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="sort-order">Order</Label>
              <select
                id="sort-order"
                className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                value={order}
                onChange={(e) => setOrder(e.target.value as 'asc' | 'desc')}
              >
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
            </div>
            <Button type="submit" variant="secondary">
              Search
            </Button>
          </form>

          {loading ? (
            <div className="flex items-center justify-center py-16" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading students" />
            </div>
          ) : students.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed py-16 text-center">
              <p className="font-medium">No students found</p>
              <p className="text-sm text-muted-foreground">
                Try a different search or filter{canManage ? ', admit a student, or import a spreadsheet' : ''}.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Admission no</th>
                    <th className="px-4 py-3 font-medium">Name</th>
                    <th className="px-4 py-3 font-medium">Class</th>
                    <th className="px-4 py-3 font-medium">Gender</th>
                    <th className="px-4 py-3 font-medium">Blood group</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Admission date</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((s) => (
                    <tr key={s.id} className="border-b last:border-0 hover:bg-muted/30">
                      <td className="px-4 py-3 font-medium">
                        <Link href={`/students/${s.id}`} className="text-accent hover:underline">
                          {s.admissionNo}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-medium">
                        <Link href={`/students/${s.id}`} className="hover:underline">
                          {s.firstName} {s.lastName}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        {s.currentEnrollment
                          ? `${s.currentEnrollment.className} ${s.currentEnrollment.sectionName}`
                          : '—'}
                      </td>
                      <td className="px-4 py-3">{GENDER_LABELS[s.gender]}</td>
                      <td className="px-4 py-3">{s.bloodGroup ? BLOOD_GROUP_LABELS[s.bloodGroup] : '—'}</td>
                      <td className="px-4 py-3">
                        <span
                          className={cn(
                            'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
                            s.status === 'ACTIVE'
                              ? 'bg-accent/15 text-accent'
                              : 'bg-destructive/10 text-destructive',
                          )}
                        >
                          {STUDENT_STATUS_LABELS[s.status]}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{s.admissionDate}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <Button asChild variant="ghost" size="sm">
                            <Link href={`/students/${s.id}`}>View</Link>
                          </Button>
                          {canManage && (
                            <>
                              <Button asChild variant="ghost" size="sm">
                                <Link href={`/students/${s.id}/edit`}>
                                  <Pencil className="size-4" /> Edit
                                </Link>
                              </Button>
                              {s.status === 'ACTIVE' ? (
                                <Button variant="ghost" size="sm" onClick={() => void handleToggleActive(s)}>
                                  <UserX className="size-4" /> Deactivate
                                </Button>
                              ) : (
                                <Button variant="ghost" size="sm" onClick={() => void handleToggleActive(s)}>
                                  <UserCheck className="size-4" /> Reactivate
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

          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              Page {page} of {totalPages} · {total} student{total === 1 ? '' : 's'}
            </span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
      {dialog}
    </div>
  );
}
