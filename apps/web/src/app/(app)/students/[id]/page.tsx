'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  Wallet,
} from 'lucide-react';
import {
  BLOOD_GROUP_LABELS,
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  GENDER_LABELS,
  GUARDIAN_RELATIONSHIPS,
  GUARDIAN_RELATIONSHIP_LABELS,
  STUDENT_STATUS_LABELS,
  type DocumentType,
  type PublicClass,
  type StudentAttendanceHistory,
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
import { AdmissionPrintView } from '@/components/students/admission-print-view';
import { useToast } from '@/components/ui/toast';
import { api, ApiClient, ApiClientError, type StudentDetail } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function StudentDetailPage() {
  const params = useParams();
  const id = params.id as string;
  const { user } = useAuth();
  const { settings } = useSettings();
  const currency = settings?.currency ?? 'PKR';
  const { confirm, dialog } = useConfirm();
  const { success } = useToast();
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [attendance, setAttendance] = useState<StudentAttendanceHistory | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [showGuardianForm, setShowGuardianForm] = useState(false);
  const [showEnrollmentForm, setShowEnrollmentForm] = useState(false);
  const [photoNonce, setPhotoNonce] = useState(0);
  const [photoUploading, setPhotoUploading] = useState(false);
  // Phase 9 — admission print: the class's monthly fee (best-effort) and
  // the photo as an object URL, so the paper form carries them.
  const [monthlyFeeMinor, setMonthlyFeeMinor] = useState<number | null>(null);
  const [printPhotoSrc, setPrintPhotoSrc] = useState<string | null>(null);
  const printPhotoRef = useRef<string | null>(null);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const canSeeDocuments = user?.role !== 'TEACHER' && user?.role !== 'ACCOUNTANT';

  const loadPhoto = useCallback(() => api.downloadStudentPhoto(id), [id, photoNonce]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = await api.getStudent(id);
      setStudent(loaded);
      // Attendance for the current month; a failure here (e.g. not enrolled
      // this year) hides the card instead of failing the whole page.
      try {
        setAttendance(await api.getStudentAttendance(id));
      } catch {
        setAttendance(null);
      }
      // Phase 9 — admission print: the class's monthly fee (sum of the fee
      // structure components) and the photo, both best-effort.
      setMonthlyFeeMinor(null);
      if (loaded.currentEnrollment) {
        try {
          const structures = await api.listFeeStructures({
            academicYearId: loaded.currentEnrollment.academicYearId,
            classId: loaded.currentEnrollment.classId,
          });
          const first = structures[0];
          setMonthlyFeeMinor(
            first ? first.components.reduce((sum, c) => sum + c.amountMinor, 0) : null,
          );
        } catch {
          setMonthlyFeeMinor(null);
        }
      }
      if (loaded.hasPhoto) {
        try {
          const file = await api.downloadStudentPhoto(id);
          if (printPhotoRef.current) URL.revokeObjectURL(printPhotoRef.current);
          printPhotoRef.current = URL.createObjectURL(file.blob);
          setPrintPhotoSrc(printPhotoRef.current);
        } catch {
          setPrintPhotoSrc(null);
        }
      } else if (printPhotoRef.current) {
        URL.revokeObjectURL(printPhotoRef.current);
        printPhotoRef.current = null;
        setPrintPhotoSrc(null);
      }
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the student.',
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const ref = printPhotoRef;
    return () => {
      // Revoke the print photo object URL on unmount.
      if (ref.current) URL.revokeObjectURL(ref.current);
    };
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleDeactivate() {
    if (!student) return;
    setNotice(null);
    try {
      await api.deactivateStudent(student.id);
      setNotice({ kind: 'success', message: `${student.firstName} ${student.lastName} has been marked as left.` });
      void load();
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not deactivate.' });
    }
  }

  async function handleReactivate() {
    if (!student) return;
    setNotice(null);
    try {
      await api.reactivateStudent(student.id);
      setNotice({ kind: 'success', message: `${student.firstName} ${student.lastName} is active again.` });
      void load();
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not reactivate.' });
    }
  }

  async function handleDelete() {
    if (!student) return;
    if (
      !(await confirm({
        title: `Delete ${student.firstName} ${student.lastName}?`,
        description:
          'The student is soft-deleted: the record and its history are kept, but the student leaves rosters and fee generation.',
        confirmLabel: 'Delete student',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    setNotice(null);
    try {
      await api.deleteStudent(student.id);
      success('Student soft-deleted. The record and its history are kept.');
      void load();
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not delete.' });
    }
  }

  async function handlePhotoUpload(file: File | undefined) {
    if (!file || !student) return;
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
      const updated = await api.uploadStudentPhoto(student.id, file);
      setStudent({ ...student, hasPhoto: updated.hasPhoto });
      setPhotoNonce((n) => n + 1);
      setNotice({ kind: 'success', message: 'Photo uploaded.' });
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not upload the photo.' });
    } finally {
      setPhotoUploading(false);
    }
  }

  async function handlePhotoRemove() {
    if (!student) return;
    if (
      !(await confirm({
        title: 'Remove photo?',
        description: `The profile photo of ${student.firstName} ${student.lastName} will be removed.`,
        confirmLabel: 'Remove photo',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    setNotice(null);
    try {
      const updated = await api.deleteStudentPhoto(student.id);
      setStudent({ ...student, hasPhoto: updated.hasPhoto });
      success('Photo removed.');
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not remove the photo.' });
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading student" />
      </div>
    );
  }

  if (!student) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>{notice?.message ?? 'Student not found.'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      {/* Paper header — only visible on the printout. */}
      <PrintHeader
        title="Student Admission Form"
        subtitle={`${student.firstName} ${student.lastName} · Admission No ${student.admissionNo}`}
      />

      {/* Paper admission form — the ONLY thing printed (Phase 9). The
          profile, attendance, guardians, documents and enrolment cards
          below are screen-only (no-print): an admission form must not
          include this month's attendance, documents or enrolment history. */}
      <div className="print-only">
        <AdmissionPrintView
          student={{
            fullName: `${student.firstName} ${student.lastName}`,
            dateOfBirth: student.dateOfBirth,
            gender: GENDER_LABELS[student.gender],
            placeOfBirth: student.placeOfBirth,
            religion: student.religion,
            bloodGroup: student.bloodGroup ? BLOOD_GROUP_LABELS[student.bloodGroup] : null,
            email: student.email,
            phone: student.phone,
            address: student.address,
            admissionNo: student.admissionNo,
            admissionDate: student.admissionDate,
            className: student.currentEnrollment?.className ?? '',
            sectionName: student.currentEnrollment?.sectionName ?? null,
            rollNo: student.currentEnrollment?.rollNo ?? null,
          }}
          guardians={student.guardians.map((g) => ({
            name: g.name,
            relationship: GUARDIAN_RELATIONSHIP_LABELS[g.relationship],
            cnic: g.cnic,
            whatsapp: g.whatsapp ?? g.phone,
            email: g.email,
          }))}
          fees={{ monthlyFeeMinor, oneTime: [] }}
          currency={currency}
          photoSrc={printPhotoSrc}
        />
      </div>

      {/* Screen header — hidden on paper (the print header above replaces it). */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">
            {student.firstName} {student.lastName}
          </h2>
          <p className="text-muted-foreground">
            {student.admissionNo} · {STUDENT_STATUS_LABELS[student.status]}
            {student.currentEnrollment &&
              ` · ${student.currentEnrollment.className} ${student.currentEnrollment.sectionName}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <PrintButton label="Print admission form" />
          <Link href={`/students/${student.id}/report`}>
            <Button variant="outline">
              <FileText className="size-4" /> Report
            </Button>
          </Link>
          <Link href={`/students/${student.id}/fees`}>
            <Button variant="outline">
              <Wallet className="size-4" /> Fee account
            </Button>
          </Link>
          {canManage && (
            <Link href={`/students/${student.id}/edit`}>
              <Button variant="outline">
                <Pencil className="size-4" /> Edit
              </Button>
            </Link>
          )}
          {canManage && student.status === 'ACTIVE' && (
            <Button variant="outline" onClick={() => void handleDeactivate()}>
              <UserX className="size-4" /> Mark as left
            </Button>
          )}
          {canManage && student.status !== 'ACTIVE' && (
            <Button variant="outline" onClick={() => void handleReactivate()}>
              <UserCheck className="size-4" /> Reactivate
            </Button>
          )}
          {canManage && (
            <Button variant="ghost" onClick={() => void handleDelete()}>
              <Trash2 className="size-4" /> Delete
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'} className="no-print">
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card className="no-print">
        <CardHeader>
          <CardTitle>Profile</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-col gap-6 sm:flex-row">
            <div className="flex flex-col items-start gap-2">
              <ProfilePhoto
                loadPhoto={loadPhoto}
                hasPhoto={student.hasPhoto}
                initials={`${student.firstName.charAt(0)}${student.lastName.charAt(0)}`}
                alt={`Photo of ${student.firstName} ${student.lastName}`}
              />
              {canManage && (
                <div className="no-print flex flex-col gap-1">
                  <Label htmlFor="student-photo" className="sr-only">
                    Upload photo
                  </Label>
                  <Input
                    id="student-photo"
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
                    onClick={() => document.getElementById('student-photo')?.click()}
                  >
                    <Upload className="size-4" />
                    {photoUploading ? 'Uploading…' : student.hasPhoto ? 'Change photo' : 'Upload photo'}
                  </Button>
                  {student.hasPhoto && (
                    <Button variant="ghost" size="sm" onClick={() => void handlePhotoRemove()}>
                      <Trash2 className="size-4" /> Remove photo
                    </Button>
                  )}
                  <p className="text-xs text-muted-foreground">JPG or PNG, max 2 MB.</p>
                </div>
              )}
            </div>
            <dl className="grid min-w-0 flex-1 gap-x-8 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Admission number" value={student.admissionNo} />
            <Detail label="Full name" value={`${student.firstName} ${student.lastName}`} />
            <Detail label="Date of birth" value={student.dateOfBirth} />
            <Detail label="Gender" value={GENDER_LABELS[student.gender]} />
            <Detail label="Place of birth" value={student.placeOfBirth ?? '—'} />
            <Detail label="Religion" value={student.religion ?? '—'} />
            <Detail label="Blood group" value={student.bloodGroup ? BLOOD_GROUP_LABELS[student.bloodGroup] : '—'} />
            <Detail label="Admission date" value={student.admissionDate} />
            <Detail label="Email" value={student.email ?? '—'} />
            <Detail label="Phone" value={student.phone ?? '—'} />
            <Detail label="Address" value={student.address ?? '—'} />
            <Detail label="Previous school" value={student.previousSchool ?? '—'} />
            <Detail label="Transport route" value={student.transportRoute ?? '—'} />
            <Detail label="Reference / Remarks" value={student.remarks ?? '—'} />
            <Detail
              label="Current class"
              value={
                student.currentEnrollment
                  ? `${student.currentEnrollment.className} ${student.currentEnrollment.sectionName} (roll no ${student.currentEnrollment.rollNo ?? '—'})`
                  : 'Not enrolled'
              }
            />
            <Detail label="Status" value={STUDENT_STATUS_LABELS[student.status]} />
          </dl>
          </div>
        </CardContent>
      </Card>

      {attendance && (
        <Card className="no-print">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div>
              <CardTitle>Attendance — this month</CardTitle>
              <CardDescription>
                {attendance.from} to {attendance.to} · {attendance.summary.workingDays} working days
              </CardDescription>
            </div>
            <Link href="/attendance/reports" className="no-print">
              <Button variant="outline" size="sm">
                Monthly report
              </Button>
            </Link>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-3 gap-4 text-sm sm:grid-cols-6">
              <Detail label="Present" value={String(attendance.summary.present)} />
              <Detail label="Absent" value={String(attendance.summary.absent)} />
              <Detail label="Late" value={String(attendance.summary.late)} />
              <Detail label="Leave" value={String(attendance.summary.leave)} />
              <Detail label="Unmarked" value={String(attendance.summary.unmarked)} />
              <Detail label="Attendance" value={`${attendance.summary.percentage.toFixed(1)}%`} />
            </dl>
          </CardContent>
        </Card>
      )}

      <Card className="no-print">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Guardians</CardTitle>
            <CardDescription>Primary contact first. Parent logins are created from here.</CardDescription>
          </div>
          {canManage && (
            <Button variant="outline" size="sm" className="no-print" onClick={() => setShowGuardianForm((v) => !v)}>
              <Plus className="size-4" /> Add guardian
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {student.guardians.length === 0 ? (
            <p className="text-sm text-muted-foreground">No guardians linked yet.</p>
          ) : (
            <div className="space-y-3">
              {student.guardians.map((g) => (
                <div key={g.id} className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3">
                  <div className="text-sm">
                    <p className="font-medium">
                      {g.name}{' '}
                      <span className="text-muted-foreground">· {GUARDIAN_RELATIONSHIP_LABELS[g.relationship]}</span>
                      {g.isPrimary && (
                        <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">
                          Primary
                        </span>
                      )}
                      {g.hasLogin && (
                        <span className="ml-2 rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">
                          Has login
                        </span>
                      )}
                    </p>
                    <p className="text-muted-foreground">
                      {[g.phone, g.whatsapp && g.whatsapp !== g.phone ? `WhatsApp ${g.whatsapp}` : null, g.email, g.occupation].filter(Boolean).join(' · ') || 'No contact details'}
                    </p>
                    {g.cnic && <p className="text-muted-foreground">CNIC {g.cnic}</p>}
                    <p className="text-muted-foreground">{g.canPickup ? 'Allowed to pick up' : 'Not allowed to pick up'}</p>
                  </div>
                  {canManage && (
                    <div className="no-print flex gap-1">
                      {!g.hasLogin && g.email && (
                        <CreateLoginButton
                          studentId={student.id}
                          guardianId={g.id}
                          onDone={(message) => {
                            setNotice({ kind: 'success', message });
                            void load();
                          }}
                          onError={(message) => setNotice({ kind: 'error', message })}
                        />
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          setNotice(null);
                          try {
                            await api.unlinkGuardian(student.id, g.id);
                            setNotice({ kind: 'success', message: `${g.name} unlinked.` });
                            void load();
                          } catch (err) {
                            setNotice({
                              kind: 'error',
                              message: err instanceof ApiClientError ? err.message : 'Could not unlink.',
                            });
                          }
                        }}
                      >
                        Unlink
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          {canManage && showGuardianForm && (
            <GuardianForm
              studentId={student.id}
              onDone={(message) => {
                setShowGuardianForm(false);
                setNotice({ kind: 'success', message });
                void load();
              }}
              onCancel={() => setShowGuardianForm(false)}
            />
          )}
        </CardContent>
      </Card>

      {canSeeDocuments && (
        <Card className="no-print">
          <CardHeader>
            <CardTitle>Documents</CardTitle>
            <CardDescription>Birth certificate, transfer certificate, photos and report cards.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {student.documents.length === 0 ? (
              <p className="text-sm text-muted-foreground">No documents yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left">
                      <th className="px-4 py-3 font-medium">Type</th>
                      <th className="px-4 py-3 font-medium">File</th>
                      <th className="px-4 py-3 font-medium">Verified</th>
                      <th className="px-4 py-3 text-right font-medium print-hidden-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {student.documents.map((d) => (
                      <tr key={d.id} className="border-b last:border-0">
                        <td className="px-4 py-3 font-medium">{DOCUMENT_TYPE_LABELS[d.type]}</td>
                        <td className="px-4 py-3">
                          {d.hasFile ? (
                            <>
                              {d.originalName}
                              <span className="text-muted-foreground">
                                {' '}
                                ({d.sizeBytes !== null ? `${Math.round(d.sizeBytes / 1024)} KB` : ''})
                              </span>
                            </>
                          ) : (
                            <span className="text-muted-foreground">No file attached yet</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {d.verifiedAt ? (
                            <span className="inline-flex items-center gap-1 text-accent">
                              <ShieldCheck className="size-4" /> {d.verifiedByName ?? 'Verified'}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="print-hidden-col px-4 py-3">
                          <div className="no-print flex justify-end gap-1">
                            {d.hasFile && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={async () => {
                                  try {
                                    ApiClient.saveFile(await api.downloadDocument(student.id, d.id));
                                  } catch (err) {
                                    setNotice({
                                      kind: 'error',
                                      message: err instanceof ApiClientError ? err.message : 'Could not download.',
                                    });
                                  }
                                }}
                              >
                                <Download className="size-4" /> Download
                              </Button>
                            )}
                            {canManage && !d.verifiedAt && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={async () => {
                                  try {
                                    await api.verifyDocument(student.id, d.id);
                                    setNotice({ kind: 'success', message: 'Document verified.' });
                                    void load();
                                  } catch (err) {
                                    setNotice({
                                      kind: 'error',
                                      message: err instanceof ApiClientError ? err.message : 'Could not verify.',
                                    });
                                  }
                                }}
                              >
                                Verify
                              </Button>
                            )}
                            {canManage && !d.verifiedAt && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={async () => {
                                  try {
                                    await api.deleteDocument(student.id, d.id);
                                    setNotice({ kind: 'success', message: 'Document deleted.' });
                                    void load();
                                  } catch (err) {
                                    setNotice({
                                      kind: 'error',
                                      message: err instanceof ApiClientError ? err.message : 'Could not delete.',
                                    });
                                  }
                                }}
                              >
                                Delete
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {canManage && (
              <DocumentUploadForm
                studentId={student.id}
                onDone={() => {
                  setNotice({ kind: 'success', message: 'Document uploaded.' });
                  void load();
                }}
                onError={(message) => setNotice({ kind: 'error', message })}
              />
            )}
          </CardContent>
        </Card>
      )}

      <Card className="no-print">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Enrolment history</CardTitle>
            <CardDescription>One enrolment per academic year — promotion never rewrites a past year.</CardDescription>
          </div>
          {canManage && (
            <Button variant="outline" size="sm" className="no-print" onClick={() => setShowEnrollmentForm((v) => !v)}>
              <Plus className="size-4" /> Add enrolment
            </Button>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {student.enrollments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No enrolments yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3 font-medium">Academic year</th>
                    <th className="px-4 py-3 font-medium">Class</th>
                    <th className="px-4 py-3 font-medium">Section</th>
                    <th className="px-4 py-3 font-medium">Roll no</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {student.enrollments.map((e) => (
                    <tr key={e.id} className="border-b last:border-0">
                      <td className="px-4 py-3 font-medium">{e.academicYearName}</td>
                      <td className="px-4 py-3">{e.className}</td>
                      <td className="px-4 py-3">{e.sectionName}</td>
                      <td className="px-4 py-3">{e.rollNo ?? '—'}</td>
                      <td className="px-4 py-3">{e.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {canManage && showEnrollmentForm && (
            <EnrollmentForm
              studentId={student.id}
              onDone={() => {
                setShowEnrollmentForm(false);
                setNotice({ kind: 'success', message: 'Enrolment added.' });
                void load();
              }}
              onCancel={() => setShowEnrollmentForm(false)}
            />
          )}
        </CardContent>
      </Card>

      <div className="no-print">
        <Link href="/students" className="text-sm text-accent hover:underline">
          ← Back to students
        </Link>
      </div>

      {dialog}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium">{value}</dd>
    </div>
  );
}

function CreateLoginButton({
  studentId,
  guardianId,
  onDone,
  onError,
}: {
  studentId: string;
  guardianId: string;
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const result = await api.createGuardianLogin(studentId, guardianId);
          onDone(
            result.temporaryPassword
              ? `Login created for ${result.email}. Temporary password (shown once): ${result.temporaryPassword}`
              : `Guardian linked to an existing login for ${result.email}.`,
          );
        } catch (err) {
          onError(err instanceof ApiClientError ? err.message : 'Could not create the login.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <KeyRound className="size-4" /> Create login
    </Button>
  );
}

function GuardianForm({
  studentId,
  onDone,
  onCancel,
}: {
  studentId: string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('FATHER');
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [cnic, setCnic] = useState('');
  const [email, setEmail] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [createLogin, setCreateLogin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await api.addGuardian(studentId, {
        name: name.trim(),
        relationship: relationship as (typeof GUARDIAN_RELATIONSHIPS)[number],
        phone: phone.trim() || undefined,
        whatsapp: whatsapp.trim() || undefined,
        cnic: cnic.trim() || undefined,
        email: email.trim() || undefined,
        isPrimary,
        createLogin,
      });
      onDone(
        result.temporaryPassword
          ? `Guardian ${result.guardian.name} added. Temporary password (shown once): ${result.temporaryPassword}`
          : `Guardian ${result.guardian.name} added.`,
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not add the guardian.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="no-print grid gap-4 rounded-md border p-4 sm:grid-cols-2" noValidate>
      {error && (
        <Alert variant="destructive" className="sm:col-span-2">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="space-y-2">
        <Label htmlFor="guardian-name">Name</Label>
        <Input id="guardian-name" value={name} onChange={(e) => setName(e.target.value)} required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="guardian-relationship">Relationship</Label>
        <select
          id="guardian-relationship"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={relationship}
          onChange={(e) => setRelationship(e.target.value)}
        >
          {GUARDIAN_RELATIONSHIPS.map((r) => (
            <option key={r} value={r}>
              {GUARDIAN_RELATIONSHIP_LABELS[r]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="guardian-phone">Phone (optional)</Label>
        <Input id="guardian-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="guardian-whatsapp">WhatsApp (optional)</Label>
        <Input
          id="guardian-whatsapp"
          value={whatsapp}
          onChange={(e) => setWhatsapp(e.target.value)}
          placeholder="03XX-XXXXXXX"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="guardian-cnic">CNIC (optional)</Label>
        <Input id="guardian-cnic" value={cnic} onChange={(e) => setCnic(e.target.value)} placeholder="35202-1234567-1" />
      </div>
      <div className="space-y-2">
        <Label htmlFor="guardian-email">Email (optional)</Label>
        <Input id="guardian-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} className="size-4" />
        Primary contact
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={createLogin}
          onChange={(e) => setCreateLogin(e.target.checked)}
          className="size-4"
        />
        Create a parent login (needs an email)
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy || !name.trim()}>
          {busy && <Loader2 className="size-4 animate-spin" />} Add guardian
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function DocumentUploadForm({
  studentId,
  onDone,
  onError,
}: {
  studentId: string;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const [type, setType] = useState<DocumentType>('BIRTH_CERT');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    try {
      await api.uploadDocument(studentId, type, file);
      setFile(null);
      onDone();
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not upload the document.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="no-print flex flex-wrap items-end gap-3 rounded-md border p-4">
      <div className="space-y-2">
        <Label htmlFor="doc-type">Document type</Label>
        <select
          id="doc-type"
          className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={type}
          onChange={(e) => setType(e.target.value as DocumentType)}
        >
          {DOCUMENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {DOCUMENT_TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="doc-file">File (JPG, PNG, WebP, PDF, Word or text, max 10 MB)</Label>
        <Input
          id="doc-file"
          type="file"
          accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.txt"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <Button type="submit" disabled={busy || !file}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Upload
      </Button>
    </form>
  );
}

function EnrollmentForm({
  studentId,
  onDone,
  onCancel,
}: {
  studentId: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selectedClass = classes.find((c) => c.id === classId);

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.addEnrollment(studentId, { classId, sectionId });
      onDone();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not add the enrolment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="no-print grid gap-4 rounded-md border p-4 sm:grid-cols-2" noValidate>
      {error && (
        <Alert variant="destructive" className="sm:col-span-2">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="space-y-2">
        <Label htmlFor="enr-class">Class</Label>
        <select
          id="enr-class"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={classId}
          onChange={(e) => { setClassId(e.target.value); setSectionId(''); }}
        >
          <option value="" disabled>
            Choose a class…
          </option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="enr-section">Section</Label>
        <select
          id="enr-section"
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={sectionId}
          disabled={!classId}
          onChange={(e) => setSectionId(e.target.value)}
        >
          <option value="" disabled>
            Choose a section…
          </option>
          {(selectedClass?.sections ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy || !classId || !sectionId}>
          {busy && <Loader2 className="size-4 animate-spin" />} Add enrolment
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
