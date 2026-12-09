'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Download, Loader2, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import {
  LEAVE_STATUS_LABELS,
  PAYSLIP_STATUS_LABELS,
  TEACHER_STATUSES,
  TEACHER_STATUS_LABELS,
  formatMoney,
  type PublicClass,
  type PublicSubject,
  type PublicTeacherDetail,
  type SalaryComponentType,
  type TeacherStatus,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { ProfilePhoto } from '@/components/ui/profile-photo';
import { useToast } from '@/components/ui/toast';
import { ApiClient, api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';
import { leaveStatusClasses, payslipStatusClasses, teacherStatusClasses } from '@/lib/teachers';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

interface ComponentRow {
  name: string;
  type: SalaryComponentType;
  value: string;
  isPercent: boolean;
}

export default function TeacherDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'USD';
  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const canPayroll =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [teacher, setTeacher] = useState<PublicTeacherDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();
  const { success } = useToast();
  const [photoNonce, setPhotoNonce] = useState(0);
  const [photoUploading, setPhotoUploading] = useState(false);

  // Phase 4 — teacher profile edit (the detail page had no edit UI at
  // all; designation, joining date, bank details and status are edited
  // here. Email and phone belong to the linked user account and are
  // managed under Users.)
  const [showEdit, setShowEdit] = useState(false);
  const [editDesignation, setEditDesignation] = useState('');
  const [editDateOfJoining, setEditDateOfJoining] = useState('');
  const [editBankDetails, setEditBankDetails] = useState('');
  const [editStatus, setEditStatus] = useState<TeacherStatus>('ACTIVE');
  const [savingEdit, setSavingEdit] = useState(false);

  function openEdit() {
    if (!teacher) return;
    setEditDesignation(teacher.designation);
    setEditDateOfJoining(teacher.dateOfJoining);
    setEditBankDetails(teacher.bankDetails ?? '');
    setEditStatus(teacher.status);
    setShowEdit(true);
  }

  async function handleSaveEdit() {
    if (!teacher) return;
    setSavingEdit(true);
    setNotice(null);
    try {
      const updated = await api.updateTeacher(teacher.id, {
        designation: editDesignation.trim(),
        dateOfJoining: editDateOfJoining,
        bankDetails: editBankDetails.trim() || null,
        status: editStatus,
      });
      setTeacher((prev) =>
        prev
          ? {
              ...prev,
              designation: updated.designation,
              dateOfJoining: updated.dateOfJoining,
              // The update response is the list shape (no bank details), so keep the saved value.
              bankDetails: editBankDetails.trim() || null,
              status: updated.status,
            }
          : prev,
      );
      setShowEdit(false);
      setNotice({ kind: 'success', message: 'Teacher profile updated.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not update the teacher.',
      });
    } finally {
      setSavingEdit(false);
    }
  }

  /** Phase 4 — soft-delete only: history is kept, the login is untouched. */
  async function handleDelete() {
    if (!teacher) return;
    const ok = await confirm({
      title: `Remove ${teacher.firstName} ${teacher.lastName}?`,
      description:
        'The profile leaves rosters and payroll. Payslips, attendance and leave history are kept. The login is untouched — deactivate it separately in Users.',
      confirmLabel: 'Remove teacher',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await api.deleteTeacher(teacher.id);
      success('Teacher removed.');
      router.push('/teachers');
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not remove the teacher.',
      });
    }
  }

  const loadPhoto = useCallback(() => api.downloadTeacherPhoto(id), [id, photoNonce]);

  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);

  const [assignClass, setAssignClass] = useState('');
  const [assignSubject, setAssignSubject] = useState('');
  const [assignSection, setAssignSection] = useState('');
  const [assigning, setAssigning] = useState(false);

  const [baseMinor, setBaseMinor] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('2026-08-01');
  const [components, setComponents] = useState<ComponentRow[]>([
    { name: 'HRA', type: 'ALLOWANCE', value: '20', isPercent: true },
    { name: 'Transport', type: 'ALLOWANCE', value: '10000', isPercent: false },
    { name: 'Tax', type: 'DEDUCTION', value: '5', isPercent: true },
  ]);
  const [savingStructure, setSavingStructure] = useState(false);

  const [advanceAmount, setAdvanceAmount] = useState('');
  const [advanceRecovery, setAdvanceRecovery] = useState('');
  const [savingAdvance, setSavingAdvance] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const detail = await api.getTeacher(id);
      setTeacher(detail);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the teacher.',
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Phase 4 — the Teachers list links here with ?edit=1 to open the
  // profile edit form straight away. Read from window (client-only
  // effect) so no Suspense boundary is needed at build time.
  useEffect(() => {
    if (teacher && new URLSearchParams(window.location.search).get('edit') === '1' && !showEdit) {
      setEditDesignation(teacher.designation);
      setEditDateOfJoining(teacher.dateOfJoining);
      setEditBankDetails(teacher.bankDetails ?? '');
      setEditStatus(teacher.status);
      setShowEdit(true);
    }
    // Only the first load opens the form.
  }, [teacher]);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
    api.listSubjects().then(setSubjects).catch(() => undefined);
  }, []);

  async function handlePhotoUpload(file: File | undefined) {
    if (!file || !teacher) return;
    if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
      setNotice({ kind: 'error', message: 'Photo must be a JPG or PNG image.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setNotice({ kind: 'error', message: 'Photo is too large (max 2 MB).' });
      return;
    }
    setPhotoUploading(true);
    setNotice(null);
    try {
      const updated = await api.uploadTeacherPhoto(teacher.id, file);
      setTeacher({ ...teacher, hasPhoto: updated.hasPhoto });
      setPhotoNonce((n) => n + 1);
      setNotice({ kind: 'success', message: 'Photo uploaded.' });
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not upload the photo.' });
    } finally {
      setPhotoUploading(false);
    }
  }

  async function handlePhotoRemove() {
    if (!teacher) return;
    if (
      !(await confirm({
        title: 'Remove photo?',
        description: `The profile photo of ${teacher.firstName} ${teacher.lastName} will be removed.`,
        confirmLabel: 'Remove photo',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    setNotice(null);
    try {
      const updated = await api.deleteTeacherPhoto(teacher.id);
      setTeacher({ ...teacher, hasPhoto: updated.hasPhoto });
      success('Photo removed.');
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not remove the photo.' });
    }
  }

  async function handleAssign(kind: 'subject' | 'classTeacher') {
    if (!teacher) return;
    setAssigning(true);
    setNotice(null);
    try {
      const result = await api.assignTeacher(
        teacher.id,
        kind === 'subject'
          ? { classId: assignClass, subjectId: assignSubject }
          : { sectionId: assignSection },
      );
      setTeacher({ ...teacher, assignments: result.assignments });
      setNotice({ kind: 'success', message: 'Assignment saved.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save the assignment.',
      });
    } finally {
      setAssigning(false);
    }
  }

  async function handleUnassign(kind: 'subject' | 'classTeacher', row: { classId: string; subjectId: string | null; sectionId: string | null }) {
    if (!teacher) return;
    setNotice(null);
    try {
      const result = await api.unassignTeacher(
        teacher.id,
        kind === 'subject'
          ? { classId: row.classId, subjectId: row.subjectId ?? undefined }
          : { sectionId: row.sectionId ?? undefined },
      );
      setTeacher({ ...teacher, assignments: result.assignments });
      setNotice({ kind: 'success', message: 'Assignment removed.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not remove the assignment.',
      });
    }
  }

  async function handleSaveStructure() {
    if (!teacher) return;
    setSavingStructure(true);
    setNotice(null);
    try {
      const payload = {
        baseMinor: Number(baseMinor),
        effectiveFrom,
        components: components
          .filter((c) => c.name.trim())
          .map((c, i) => ({
            name: c.name.trim(),
            type: c.type,
            ...(c.isPercent
              ? { percentOfBase: Number(c.value) }
              : { amountMinor: Number(c.value) }),
            sortOrder: i,
          })),
      };
      const created = await api.createSalaryStructure(teacher.id, payload);
      setTeacher({ ...teacher, salaryStructures: [created, ...teacher.salaryStructures] });
      setNotice({ kind: 'success', message: 'Salary structure saved (previous one closed).' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save the structure.',
      });
    } finally {
      setSavingStructure(false);
    }
  }

  async function handleSaveAdvance() {
    if (!teacher) return;
    setSavingAdvance(true);
    setNotice(null);
    try {
      const created = await api.createAdvance(teacher.id, {
        amountMinor: Number(advanceAmount),
        recoveryPerMonthMinor: Number(advanceRecovery),
      });
      setTeacher({ ...teacher, advances: [created, ...teacher.advances] });
      setNotice({ kind: 'success', message: 'Advance recorded.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not record the advance.',
      });
    } finally {
      setSavingAdvance(false);
    }
  }

  async function handleCancelAdvance(advanceId: string) {
    if (!teacher) return;
    setNotice(null);
    try {
      const updated = await api.cancelAdvance(teacher.id, advanceId, 'Cancelled by admin');
      setTeacher({
        ...teacher,
        advances: teacher.advances.map((a) => (a.id === advanceId ? updated : a)),
      });
      setNotice({ kind: 'success', message: 'Advance cancelled (remaining balance written off).' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not cancel the advance.',
      });
    }
  }

  async function handleDownloadSlip(payslipId: string) {
    try {
      const file = await api.downloadPayslip(payslipId);
      ApiClient.saveFile(file);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not download the slip.',
      });
    }
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading teacher…
      </p>
    );
  }

  if (!teacher) {
    return (
      <Alert variant="destructive">
        <AlertDescription>Teacher not found.</AlertDescription>
      </Alert>
    );
  }

  const summary = teacher.attendanceSummary;

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            {teacher.firstName} {teacher.lastName}
          </h1>
          <p className="text-sm text-muted-foreground">
            {teacher.employeeNo} · {teacher.designation} · Joined {teacher.dateOfJoining}
          </p>
        </div>
        <div className="flex gap-2">
          <span
            className={cn(
              'inline-flex rounded-full px-2 py-1 text-xs font-medium',
              teacherStatusClasses(teacher.status),
            )}
          >
            {TEACHER_STATUS_LABELS[teacher.status]}
          </span>
          <PrintButton label="Print profile" />
          {canManage && (
            <Button variant="outline" onClick={() => (showEdit ? setShowEdit(false) : openEdit())}>
              <Pencil className="size-4" /> {showEdit ? 'Cancel edit' : 'Edit profile'}
            </Button>
          )}
          {canManage && (
            <Button variant="outline" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => void handleDelete()}>
              <Trash2 className="size-4" /> Remove
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <PrintHeader
        title={`Teacher Profile — ${teacher.firstName} ${teacher.lastName} (${teacher.employeeNo})`}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {showEdit && (
              <div className="space-y-3 rounded-md border bg-muted/30 p-4">
                <div className="space-y-1">
                  <Label htmlFor="edit-designation">Designation</Label>
                  <Input
                    id="edit-designation"
                    value={editDesignation}
                    onChange={(e) => setEditDesignation(e.target.value)}
                  />
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="edit-date-of-joining">Date of joining</Label>
                    <Input
                      id="edit-date-of-joining"
                      type="date"
                      value={editDateOfJoining}
                      onChange={(e) => setEditDateOfJoining(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="edit-status">Status</Label>
                    <select
                      id="edit-status"
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as TeacherStatus)}
                    >
                      {TEACHER_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {TEACHER_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-bank-details">Bank details</Label>
                  <Input
                    id="edit-bank-details"
                    value={editBankDetails}
                    onChange={(e) => setEditBankDetails(e.target.value)}
                    placeholder="Account title, number, bank"
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Email and phone belong to the linked user account — change them under Users.
                </p>
                <div className="flex gap-2">
                  <Button size="sm" disabled={savingEdit || !editDesignation.trim() || !editDateOfJoining} onClick={() => void handleSaveEdit()}>
                    {savingEdit && <Loader2 className="size-4 animate-spin" />} Save changes
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setShowEdit(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}
            <div className="flex items-start gap-4">
              <ProfilePhoto
                loadPhoto={loadPhoto}
                hasPhoto={teacher.hasPhoto}
                initials={`${teacher.firstName.charAt(0)}${teacher.lastName.charAt(0)}`}
                alt={`Photo of ${teacher.firstName} ${teacher.lastName}`}
                size="md"
              />
              {canManage && (
                <div className="no-print flex flex-col items-start gap-1">
                  <Label htmlFor="teacher-photo" className="sr-only">
                    Upload photo
                  </Label>
                  <Input
                    id="teacher-photo"
                    type="file"
                    accept="image/jpeg,image/png"
                    className="hidden"
                    onChange={(e) => {
                      void handlePhotoUpload(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={photoUploading}
                    onClick={() => document.getElementById('teacher-photo')?.click()}
                  >
                    <Upload className="size-4" />
                    {photoUploading ? 'Uploading…' : teacher.hasPhoto ? 'Change photo' : 'Upload photo'}
                  </Button>
                  {teacher.hasPhoto && (
                    <Button variant="ghost" size="sm" onClick={() => void handlePhotoRemove()}>
                      <Trash2 className="size-4" /> Remove photo
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">JPG or PNG, max 2 MB.</p>
                </div>
              )}
            </div>
            <p>
              <span className="text-muted-foreground">Email: </span>
              {teacher.email}
            </p>
            <p>
              <span className="text-muted-foreground">Phone: </span>
              {teacher.phone ?? '—'}
            </p>
            <p>
              <span className="text-muted-foreground">Bank details: </span>
              {teacher.bankDetails ?? '—'}
            </p>
            <div>
              <p className="text-muted-foreground">Qualifications</p>
              {teacher.qualifications.length === 0 ? (
                <p>—</p>
              ) : (
                <ul className="list-disc pl-5">
                  {teacher.qualifications.map((q, i) => (
                    <li key={i}>
                      {q.title}
                      {q.institution ? ` — ${q.institution}` : ''}
                      {q.year ? ` (${q.year})` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {summary && (
              <div className="rounded-md bg-muted/50 p-3">
                <p className="font-medium">Attendance — this month</p>
                <p className="text-muted-foreground">
                  Present {summary.present} · Absent {summary.absent} · Late {summary.late} · Leave{' '}
                  {summary.leave} · Unmarked {summary.unmarked} · {summary.percentage}%
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Assignments</CardTitle>
            <CardDescription>Subject teacher and class teacher roles.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {teacher.assignments.length === 0 ? (
              <p className="text-muted-foreground">No assignments yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {teacher.assignments.map((a, i) => (
                  <li key={i} className="flex items-center justify-between gap-2">
                    <span>
                      {a.kind === 'SUBJECT'
                        ? `${a.subjectName} — ${a.className}`
                        : `Class teacher — ${a.className} ${a.sectionName ?? ''}`}
                    </span>
                    {canManage && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Remove assignment"
                        onClick={() =>
                          handleUnassign(a.kind === 'SUBJECT' ? 'subject' : 'classTeacher', a)
                        }
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage && (
              <div className="space-y-3 border-t pt-3">
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    aria-label="Class"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={assignClass}
                    onChange={(e) => {
                      setAssignClass(e.target.value);
                      setAssignSection('');
                    }}
                  >
                    <option value="">Class…</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Subject"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={assignSubject}
                    onChange={(e) => setAssignSubject(e.target.value)}
                  >
                    <option value="">Subject…</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    disabled={assigning || !assignClass || !assignSubject}
                    onClick={() => handleAssign('subject')}
                  >
                    Assign subject
                  </Button>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <select
                    aria-label="Section"
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={assignSection}
                    onChange={(e) => setAssignSection(e.target.value)}
                  >
                    <option value="">Class teacher of section…</option>
                    {classes.flatMap((c) =>
                      (c.sections ?? []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {c.name} — {s.name}
                        </option>
                      )),
                    )}
                  </select>
                  <Button
                    variant="outline"
                    disabled={assigning || !assignSection}
                    onClick={() => handleAssign('classTeacher')}
                  >
                    Assign class teacher
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Leave history</CardTitle>
          <CardDescription>
            <Link href="/teachers/leave" className="text-primary hover:underline">
              Open the leave page
            </Link>{' '}
            to file or decide requests.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {teacher.leaveRequests.length === 0 ? (
            <p className="text-sm text-muted-foreground">No leave requests.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Type</th>
                    <th className="py-2 pr-3 font-medium">From</th>
                    <th className="py-2 pr-3 font-medium">To</th>
                    <th className="py-2 pr-3 font-medium">Working days</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {teacher.leaveRequests.map((l) => (
                    <tr key={l.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">{l.type}</td>
                      <td className="py-2 pr-3">{l.fromDate}</td>
                      <td className="py-2 pr-3">{l.toDate}</td>
                      <td className="py-2 pr-3">{l.workingDays}</td>
                      <td className="py-2 pr-3">
                        <span
                          className={cn(
                            'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                            leaveStatusClasses(l.status),
                          )}
                        >
                          {LEAVE_STATUS_LABELS[l.status]}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Salary structures</CardTitle>
            <CardDescription>Versioned — a new structure closes the previous one.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {teacher.salaryStructures.length === 0 ? (
              <p className="text-muted-foreground">No salary structure yet.</p>
            ) : (
              teacher.salaryStructures.map((s) => (
                <div key={s.id} className="rounded-md border p-3">
                  <p className="font-medium">
                    Base {formatMoney(s.baseMinor, currency)} · from {s.effectiveFrom}
                    {s.effectiveTo ? ` to ${s.effectiveTo}` : ' (current)'}
                  </p>
                  <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                    {s.components.map((c) => (
                      <li key={c.id}>
                        {c.name} ({c.type.toLowerCase()}):{' '}
                        {c.amountMinor !== null
                          ? formatMoney(c.amountMinor, currency)
                          : `${c.percentOfBase}% of base`}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
            {canPayroll && (
              <div className="space-y-3 border-t pt-3">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="base">Base salary (minor units)</Label>
                    <Input
                      id="base"
                      inputMode="numeric"
                      value={baseMinor}
                      onChange={(e) => setBaseMinor(e.target.value)}
                      placeholder="e.g. 150000"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="effectiveFrom">Effective from</Label>
                    <Input
                      id="effectiveFrom"
                      type="date"
                      value={effectiveFrom}
                      onChange={(e) => setEffectiveFrom(e.target.value)}
                    />
                  </div>
                </div>
                {components.map((c, i) => (
                  <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr]">
                    <Input
                      aria-label="Component name"
                      placeholder="e.g. HRA"
                      value={c.name}
                      onChange={(e) =>
                        setComponents((rows) => rows.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))
                      }
                    />
                    <select
                      aria-label="Component type"
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={c.type}
                      onChange={(e) =>
                        setComponents((rows) =>
                          rows.map((r, j) => (j === i ? { ...r, type: e.target.value as SalaryComponentType } : r)),
                        )
                      }
                    >
                      <option value="ALLOWANCE">Allowance</option>
                      <option value="DEDUCTION">Deduction</option>
                    </select>
                    <Input
                      aria-label="Component value"
                      inputMode="numeric"
                      placeholder={c.isPercent ? '% of base' : 'Amount'}
                      value={c.value}
                      onChange={(e) =>
                        setComponents((rows) => rows.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)))
                      }
                    />
                    <select
                      aria-label="Value kind"
                      className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={c.isPercent ? 'percent' : 'amount'}
                      onChange={(e) =>
                        setComponents((rows) =>
                          rows.map((r, j) => (j === i ? { ...r, isPercent: e.target.value === 'percent' } : r)),
                        )
                      }
                    >
                      <option value="percent">% of base</option>
                      <option value="amount">Fixed amount</option>
                    </select>
                  </div>
                ))}
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setComponents((rows) => [...rows, { name: '', type: 'ALLOWANCE', value: '', isPercent: false }])
                    }
                  >
                    <Plus className="mr-1 size-4" /> Component
                  </Button>
                  <Button
                    type="button"
                    disabled={savingStructure || !baseMinor}
                    onClick={handleSaveStructure}
                  >
                    {savingStructure && <Loader2 className="mr-2 size-4 animate-spin" />}
                    Save structure
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Advances & payslips</CardTitle>
            <CardDescription>Advances recover automatically in payroll.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {teacher.advances.length === 0 ? (
              <p className="text-muted-foreground">No advances.</p>
            ) : (
              <ul className="space-y-2">
                {teacher.advances.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 rounded-md border p-2.5">
                    <span>
                      {formatMoney(a.amountMinor, currency)} · {formatMoney(a.recoveryPerMonthMinor, currency)}
                      /month · balance {formatMoney(a.balanceMinor, currency)} · {a.status.toLowerCase()}
                    </span>
                    {canPayroll && a.status === 'ACTIVE' && (
                      <Button variant="outline" size="sm" onClick={() => handleCancelAdvance(a.id)}>
                        Cancel
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canPayroll && (
              <div className="flex gap-2">
                <Input
                  aria-label="Advance amount (minor units)"
                  inputMode="numeric"
                  placeholder="Advance amount"
                  value={advanceAmount}
                  onChange={(e) => setAdvanceAmount(e.target.value)}
                />
                <Input
                  aria-label="Monthly recovery (minor units)"
                  inputMode="numeric"
                  placeholder="Recovery / month"
                  value={advanceRecovery}
                  onChange={(e) => setAdvanceRecovery(e.target.value)}
                />
                <Button disabled={savingAdvance || !advanceAmount || !advanceRecovery} onClick={handleSaveAdvance}>
                  Record
                </Button>
              </div>
            )}
            <div>
              <p className="mb-2 font-medium">Payslips</p>
              {teacher.payslips.length === 0 ? (
                <p className="text-muted-foreground">No payslips yet.</p>
              ) : (
                <ul className="space-y-2">
                  {teacher.payslips.map((p) => (
                    <li key={p.id} className="flex items-center justify-between gap-2 rounded-md border p-2.5">
                      <span>
                        <Link href={`/teachers/payslips/${p.id}`} className="font-medium text-primary hover:underline">
                          {p.slipNo}
                        </Link>{' '}
                        · {p.month}/{p.year} · net {formatMoney(p.netMinor, currency)} ·{' '}
                        <span
                          className={cn(
                            'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                            payslipStatusClasses(p.status),
                          )}
                        >
                          {PAYSLIP_STATUS_LABELS[p.status]}
                        </span>
                      </span>
                      <Button variant="ghost" size="icon" aria-label="Download slip" onClick={() => handleDownloadSlip(p.id)}>
                        <Download className="size-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {dialog}
    </div>
  );
}
