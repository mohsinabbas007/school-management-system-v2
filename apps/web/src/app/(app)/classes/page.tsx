'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import type { PublicClass, PublicSubject, PublicUser } from '@sms/shared';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useConfirm } from '@/components/ui/confirm-dialog';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function ClassesPage() {
  const { user } = useAuth();
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const [teachers, setTeachers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  // Phase 4 — subjects could be created and deleted but never edited.
  const [editingSubject, setEditingSubject] = useState<PublicSubject | null>(null);
  const [editSubjectName, setEditSubjectName] = useState('');
  const [editSubjectCode, setEditSubjectCode] = useState('');
  const [editSubjectCore, setEditSubjectCore] = useState(true);
  const [savingSubject, setSavingSubject] = useState(false);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cls, subs] = await Promise.all([api.listClasses(), api.listSubjects()]);
      setClasses(cls);
      setSubjects(subs);
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not load classes.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (canManage) {
      api
        .listUsers({ role: 'TEACHER', pageSize: 100 })
        .then((r) => setTeachers(r.data))
        .catch(() => undefined);
    }
  }, [canManage]);

  async function handleDeleteClass(cls: PublicClass) {
    setNotice(null);
    try {
      await api.deleteClass(cls.id);
      setNotice({ kind: 'success', message: `${cls.name} deleted.` });
      void load();
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not delete the class.' });
    }
  }

  async function handleDeleteSubject(subject: PublicSubject) {
    setNotice(null);
    try {
      await api.deleteSubject(subject.id);
      setNotice({ kind: 'success', message: `${subject.name} deleted.` });
      void load();
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not delete the subject.' });
    }
  }

  function openSubjectEdit(subject: PublicSubject) {
    setEditingSubject(subject);
    setEditSubjectName(subject.name);
    setEditSubjectCode(subject.code);
    setEditSubjectCore(subject.isCore);
  }

  async function handleSaveSubject() {
    if (!editingSubject) return;
    if (!editSubjectName.trim() || !editSubjectCode.trim()) return;
    setSavingSubject(true);
    setNotice(null);
    try {
      await api.updateSubject(editingSubject.id, {
        name: editSubjectName.trim(),
        code: editSubjectCode.trim(),
        isCore: editSubjectCore,
      });
      setNotice({ kind: 'success', message: `Subject updated to ${editSubjectName.trim()}.` });
      setEditingSubject(null);
      void load();
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not update the subject.' });
    } finally {
      setSavingSubject(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Classes"
        description="Classes belong to the current academic year. Sections, class teachers and subject assignments are managed here."
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {canManage && (
        <CreateClassForm
          onDone={(message) => {
            setNotice({ kind: 'success', message });
            void load();
          }}
          onError={(message) => setNotice({ kind: 'error', message })}
        />
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16" role="status">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading classes" />
        </div>
      ) : classes.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <p className="font-medium">No classes yet</p>
            <p className="text-sm text-muted-foreground">Create the first class above to start admitting students.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 xl:grid-cols-2">
          {classes.map((cls) => (
            <ClassCard
              key={cls.id}
              cls={cls}
              subjects={subjects}
              teachers={teachers}
              canManage={canManage}
              onChanged={() => void load()}
              onDelete={() => void handleDeleteClass(cls)}
              onError={(message) => setNotice({ kind: 'error', message })}
              onSuccess={(message) => setNotice({ kind: 'success', message })}
            />
          ))}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Subjects</CardTitle>
          <CardDescription>Subjects are shared across classes; each class assigns the ones it takes.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {subjects.length === 0 ? (
            <p className="text-sm text-muted-foreground">No subjects yet.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {subjects.map((s) => (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm"
                >
                  {s.name} <span className="text-muted-foreground">({s.code})</span>
                  {!s.isCore && <span className="text-xs text-muted-foreground">optional</span>}
                  {canManage && (
                    <>
                      <button
                        type="button"
                        aria-label={`Edit ${s.name}`}
                        className="text-muted-foreground hover:text-foreground hover:underline"
                        onClick={() => openSubjectEdit(s)}
                      >
                        <Pencil className="size-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${s.name}`}
                        className="text-destructive hover:underline"
                        onClick={() => void handleDeleteSubject(s)}
                      >
                        <Trash2 className="size-3" />
                      </button>
                    </>
                  )}
                </span>
              ))}
            </div>
          )}
          {editingSubject && canManage && (
            <div className="flex flex-wrap items-end gap-3 rounded-md border p-3">
              <div className="min-w-40 flex-1 space-y-1">
                <Label htmlFor="edit-subject-name">Subject name</Label>
                <Input
                  id="edit-subject-name"
                  value={editSubjectName}
                  onChange={(e) => setEditSubjectName(e.target.value)}
                />
              </div>
              <div className="w-32 space-y-1">
                <Label htmlFor="edit-subject-code">Code</Label>
                <Input
                  id="edit-subject-code"
                  value={editSubjectCode}
                  onChange={(e) => setEditSubjectCode(e.target.value)}
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={editSubjectCore}
                  onChange={(e) => setEditSubjectCore(e.target.checked)}
                />
                Core subject
              </label>
              <Button
                size="sm"
                disabled={savingSubject || !editSubjectName.trim() || !editSubjectCode.trim()}
                onClick={() => void handleSaveSubject()}
              >
                {savingSubject && <Loader2 className="size-4 animate-spin" />} Save
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditingSubject(null)}>
                Cancel
              </Button>
            </div>
          )}
          {canManage && (
            <CreateSubjectForm
              onDone={(message) => {
                setNotice({ kind: 'success', message });
                void load();
              }}
              onError={(message) => setNotice({ kind: 'error', message })}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function CreateClassForm({ onDone, onError }: { onDone: (m: string) => void; onError: (m: string) => void }) {
  const [name, setName] = useState('');
  const [level, setLevel] = useState('1');
  const [sections, setSections] = useState('A, B');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await api.createClass({
        name: name.trim(),
        level: Number(level),
        sections: sections
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      setName('');
      setLevel(String(created.level + 1));
      onDone(`${created.name} created with ${created.sections.length} sections.`);
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not create the class.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create a class</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <div className="space-y-2">
            <Label htmlFor="class-name">Name</Label>
            <Input id="class-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Class-1" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="class-level">Level (order)</Label>
            <Input id="class-level" type="number" min={1} max={20} value={level} onChange={(e) => setLevel(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="class-sections">Sections (comma-separated)</Label>
            <Input id="class-sections" value={sections} onChange={(e) => setSections(e.target.value)} placeholder="A, B" />
          </div>
          <Button type="submit" disabled={busy || !name.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" />} <Plus className="size-4" /> Create class
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function CreateSubjectForm({ onDone, onError }: { onDone: (m: string) => void; onError: (m: string) => void }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [isCore, setIsCore] = useState(true);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const created = await api.createSubject({ name: name.trim(), code: code.trim().toUpperCase(), isCore });
      setName('');
      setCode('');
      onDone(`${created.name} (${created.code}) created.`);
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not create the subject.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
      <div className="space-y-2">
        <Label htmlFor="subject-name">Name</Label>
        <Input id="subject-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Mathematics" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="subject-code">Code</Label>
        <Input id="subject-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="MATH" required />
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isCore} onChange={(e) => setIsCore(e.target.checked)} className="size-4" />
        Core subject
      </label>
      <Button type="submit" disabled={busy || !name.trim() || !code.trim()}>
        {busy && <Loader2 className="size-4 animate-spin" />} Add subject
      </Button>
    </form>
  );
}

function ClassCard({
  cls,
  subjects,
  teachers,
  canManage,
  onChanged,
  onDelete,
  onError,
  onSuccess,
}: {
  cls: PublicClass;
  subjects: PublicSubject[];
  teachers: PublicUser[];
  canManage: boolean;
  onChanged: () => void;
  onDelete: () => void;
  onError: (m: string) => void;
  onSuccess: (m: string) => void;
}) {
  const [showSectionForm, setShowSectionForm] = useState(false);
  const [showSubjectForm, setShowSubjectForm] = useState(false);
  // Phase 4 — class rename (the card only had Delete before).
  const [showRename, setShowRename] = useState(false);
  const [renameName, setRenameName] = useState(cls.name);
  const [renameLevel, setRenameLevel] = useState(String(cls.level));
  const [renaming, setRenaming] = useState(false);
  // Phase 4 — sections could be added but never edited or removed, and an
  // assigned subject's teacher/marks could only change by removing + re-adding.
  const { confirm, dialog } = useConfirm();
  const [editingSection, setEditingSection] = useState<PublicClass['sections'][number] | null>(null);
  const [editingAssignment, setEditingAssignment] = useState<string | null>(null);
  const [editAssignmentTeacher, setEditAssignmentTeacher] = useState('');
  const [editAssignmentMax, setEditAssignmentMax] = useState('100');
  const [editAssignmentPass, setEditAssignmentPass] = useState('40');
  const [savingAssignment, setSavingAssignment] = useState(false);

  async function handleDeleteSection(section: PublicClass['sections'][number]) {
    const ok = await confirm({
      title: `Delete section ${section.name}?`,
      description:
        section.studentCount > 0
          ? `This section has ${section.studentCount} student${section.studentCount === 1 ? '' : 's'} — move them first, or the delete will be refused.`
          : 'The section has no students.',
      confirmLabel: 'Delete section',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await api.deleteSection(cls.id, section.id);
      onSuccess(`Section ${section.name} deleted.`);
      onChanged();
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not delete the section.');
    }
  }

  function openAssignmentEdit(a: PublicClass['subjects'][number]) {
    setEditingAssignment(a.subjectId);
    setEditAssignmentTeacher(a.teacherId ?? '');
    setEditAssignmentMax(String(a.maxMarks));
    setEditAssignmentPass(String(a.passMarks));
  }

  async function handleSaveAssignment(subjectId: string) {
    const max = Number(editAssignmentMax);
    const pass = Number(editAssignmentPass);
    if (!Number.isInteger(max) || max < 1 || !Number.isInteger(pass) || pass < 0 || pass > max) return;
    setSavingAssignment(true);
    try {
      await api.updateClassSubject(cls.id, subjectId, {
        teacherId: editAssignmentTeacher || null,
        maxMarks: max,
        passMarks: pass,
      });
      setEditingAssignment(null);
      onSuccess('Subject assignment updated.');
      onChanged();
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not update the assignment.');
    } finally {
      setSavingAssignment(false);
    }
  }

  async function handleRename() {
    const level = Number(renameLevel);
    if (!renameName.trim() || !Number.isInteger(level) || level < 0) return;
    setRenaming(true);
    try {
      await api.updateClass(cls.id, { name: renameName.trim(), level });
      setShowRename(false);
      onSuccess(`Class renamed to ${renameName.trim()}.`);
      onChanged();
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not rename the class.');
    } finally {
      setRenaming(false);
    }
  }

  return (
    <>
    <Card className="min-w-0">
      <CardHeader className="flex flex-row items-start justify-between space-y-0">
        <div>
          <CardTitle>
            {cls.name} <span className="text-sm font-normal text-muted-foreground">· Level {cls.level}</span>
          </CardTitle>
          <CardDescription>
            {cls.academicYearName} · {cls.studentCount} student{cls.studentCount === 1 ? '' : 's'}
          </CardDescription>
        </div>
        {canManage && (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setRenameName(cls.name);
                setRenameLevel(String(cls.level));
                setShowRename((v) => !v);
              }}
            >
              <Pencil className="size-4" /> Rename
            </Button>
            <Button variant="ghost" size="sm" onClick={onDelete}>
              <Trash2 className="size-4" /> Delete
            </Button>
          </div>
        )}
      </CardHeader>
      {showRename && canManage && (
        <CardContent className="border-b pb-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-40 flex-1 space-y-1">
              <Label htmlFor={`rename-name-${cls.id}`}>Class name</Label>
              <Input
                id={`rename-name-${cls.id}`}
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
              />
            </div>
            <div className="w-24 space-y-1">
              <Label htmlFor={`rename-level-${cls.id}`}>Level</Label>
              <Input
                id={`rename-level-${cls.id}`}
                type="number"
                min={0}
                value={renameLevel}
                onChange={(e) => setRenameLevel(e.target.value)}
              />
            </div>
            <Button size="sm" disabled={renaming || !renameName.trim()} onClick={() => void handleRename()}>
              {renaming && <Loader2 className="size-4 animate-spin" />} Save
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowRename(false)}>
              Cancel
            </Button>
          </div>
        </CardContent>
      )}
      <CardContent className="space-y-5">
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Sections</h3>
            {canManage && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setEditingSection(null);
                  setShowSectionForm((v) => !v);
                }}
              >
                <Plus className="size-4" /> Add section
              </Button>
            )}
          </div>
          {cls.sections.length === 0 ? (
            <p className="text-sm text-muted-foreground">No sections yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-2 font-medium">Section</th>
                    <th className="px-4 py-2 font-medium">Capacity</th>
                    <th className="px-4 py-2 font-medium">Students</th>
                    <th className="px-4 py-2 font-medium">Class teacher</th>
                    <th className="px-4 py-2 text-right font-medium print-hidden-col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {cls.sections.map((s) => (
                    <tr key={s.id} className="border-b last:border-0">
                      <td className="px-4 py-2 font-medium">{s.name}</td>
                      <td className="px-4 py-2">{s.capacity}</td>
                      <td className="px-4 py-2">{s.studentCount}</td>
                      <td className="px-4 py-2">{s.classTeacherName ?? '—'}</td>
                      <td className="print-hidden-col px-4 py-2">
                        {canManage && (
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setEditingSection(s);
                                setShowSectionForm(true);
                              }}
                            >
                              <Pencil className="size-4" /> Edit
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => void handleDeleteSection(s)}>
                              <Trash2 className="size-4" /> Delete
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {canManage && showSectionForm && (
            <AddSectionForm
              classId={cls.id}
              teachers={teachers}
              section={editingSection ?? undefined}
              onDone={(message) => {
                setShowSectionForm(false);
                setEditingSection(null);
                onSuccess(message);
                onChanged();
              }}
              onError={onError}
              onCancel={() => {
                setShowSectionForm(false);
                setEditingSection(null);
              }}
            />
          )}
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Subjects</h3>
            {canManage && (
              <Button variant="outline" size="sm" onClick={() => setShowSubjectForm((v) => !v)}>
                <Plus className="size-4" /> Assign subject
              </Button>
            )}
          </div>
          {cls.subjects.length === 0 ? (
            <p className="text-sm text-muted-foreground">No subjects assigned yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {cls.subjects.map((s) => (
                <li key={s.subjectId} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2">
                  <span>
                    <span className="font-medium">{s.subjectName}</span>
                    <span className="text-muted-foreground">
                      {' '}
                      ({s.subjectCode}) · {s.teacherName ?? 'no teacher'} · max {s.maxMarks}, pass {s.passMarks}
                    </span>
                  </span>
                  {canManage && (
                    <span className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground hover:underline"
                        onClick={() => openAssignmentEdit(s)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="text-destructive hover:underline"
                        onClick={async () => {
                          try {
                            await api.removeClassSubject(cls.id, s.subjectId);
                            onSuccess(`${s.subjectName} removed from ${cls.name}.`);
                            onChanged();
                          } catch (err) {
                            onError(err instanceof ApiClientError ? err.message : 'Could not remove the subject.');
                          }
                        }}
                      >
                        Remove
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canManage && editingAssignment && (
            <div className="mt-3 flex flex-wrap items-end gap-3 rounded-md border p-3">
              <div className="min-w-40 flex-1 space-y-1">
                <Label htmlFor={`assign-teacher-${cls.id}`}>Teacher</Label>
                <select
                  id={`assign-teacher-${cls.id}`}
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={editAssignmentTeacher}
                  onChange={(e) => setEditAssignmentTeacher(e.target.value)}
                >
                  <option value="">No teacher</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.firstName} {t.lastName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="w-24 space-y-1">
                <Label htmlFor={`assign-max-${cls.id}`}>Max marks</Label>
                <Input
                  id={`assign-max-${cls.id}`}
                  type="number"
                  min={1}
                  max={1000}
                  value={editAssignmentMax}
                  onChange={(e) => setEditAssignmentMax(e.target.value)}
                />
              </div>
              <div className="w-24 space-y-1">
                <Label htmlFor={`assign-pass-${cls.id}`}>Pass marks</Label>
                <Input
                  id={`assign-pass-${cls.id}`}
                  type="number"
                  min={0}
                  max={1000}
                  value={editAssignmentPass}
                  onChange={(e) => setEditAssignmentPass(e.target.value)}
                />
              </div>
              <Button size="sm" disabled={savingAssignment} onClick={() => void handleSaveAssignment(editingAssignment)}>
                {savingAssignment && <Loader2 className="size-4 animate-spin" />} Save
              </Button>
              <Button size="sm" variant="outline" onClick={() => setEditingAssignment(null)}>
                Cancel
              </Button>
            </div>
          )}
          {canManage && showSubjectForm && (
            <AssignSubjectForm
              classId={cls.id}
              subjects={subjects.filter((s) => !cls.subjects.some((a) => a.subjectId === s.id))}
              teachers={teachers}
              onDone={(message) => {
                setShowSubjectForm(false);
                onSuccess(message);
                onChanged();
              }}
              onError={onError}
              onCancel={() => setShowSubjectForm(false)}
            />
          )}
        </div>
      </CardContent>
    </Card>
      {dialog}
    </>
  );
}

function AddSectionForm({
  classId,
  teachers,
  section,
  onDone,
  onError,
  onCancel,
}: {
  classId: string;
  teachers: PublicUser[];
  /** Phase 4 — when set, the form edits this section instead of creating one. */
  section?: PublicClass['sections'][number];
  onDone: (m: string) => void;
  onError: (m: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(section?.name ?? '');
  const [capacity, setCapacity] = useState(String(section?.capacity ?? 30));
  const [teacherId, setTeacherId] = useState(section?.classTeacherId ?? '');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (section) {
        const updated = await api.updateSection(classId, section.id, {
          name: name.trim(),
          capacity: Number(capacity),
          classTeacherId: teacherId || null,
        });
        onDone(`Section ${updated.name} updated.`);
      } else {
        const created = await api.createSection(classId, {
          name: name.trim(),
          capacity: Number(capacity),
          classTeacherId: teacherId || null,
        });
        onDone(`Section ${created.name} added.`);
      }
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : section ? 'Could not update the section.' : 'Could not add the section.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3 rounded-md border p-3">
      <div className="space-y-2">
        <Label htmlFor="section-name">Name</Label>
        <Input id="section-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="C" required />
      </div>
      <div className="space-y-2">
        <Label htmlFor="section-capacity">Capacity</Label>
        <Input id="section-capacity" type="number" min={1} max={200} value={capacity} onChange={(e) => setCapacity(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="section-teacher">Class teacher (optional)</Label>
        <select
          id="section-teacher"
          className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={teacherId}
          onChange={(e) => setTeacherId(e.target.value)}
        >
          <option value="">No class teacher</option>
          {teachers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.firstName} {t.lastName}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={busy || !name.trim()}>
        {busy && <Loader2 className="size-4 animate-spin" />} {section ? 'Save changes' : 'Add section'}
      </Button>
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}

function AssignSubjectForm({
  classId,
  subjects,
  teachers,
  onDone,
  onError,
  onCancel,
}: {
  classId: string;
  subjects: PublicSubject[];
  teachers: PublicUser[];
  onDone: (m: string) => void;
  onError: (m: string) => void;
  onCancel: () => void;
}) {
  const [subjectId, setSubjectId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [maxMarks, setMaxMarks] = useState('100');
  const [passMarks, setPassMarks] = useState('40');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const assigned = await api.assignSubject(classId, {
        subjectId,
        teacherId: teacherId || null,
        maxMarks: Number(maxMarks),
        passMarks: Number(passMarks),
      });
      onDone(`${assigned.subjectName} assigned.`);
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not assign the subject.');
    } finally {
      setBusy(false);
    }
  }

  if (subjects.length === 0) {
    return <p className="mt-3 text-sm text-muted-foreground">All subjects are already assigned to this class.</p>;
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-wrap items-end gap-3 rounded-md border p-3">
      <div className="space-y-2">
        <Label htmlFor="assign-subject">Subject</Label>
        <select
          id="assign-subject"
          className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={subjectId}
          onChange={(e) => setSubjectId(e.target.value)}
        >
          <option value="" disabled>
            Choose a subject…
          </option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} ({s.code})
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="assign-teacher">Teacher (optional)</Label>
        <select
          id="assign-teacher"
          className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={teacherId}
          onChange={(e) => setTeacherId(e.target.value)}
        >
          <option value="">No teacher</option>
          {teachers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.firstName} {t.lastName}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="assign-max">Max marks</Label>
        <Input id="assign-max" type="number" min={1} max={1000} value={maxMarks} onChange={(e) => setMaxMarks(e.target.value)} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="assign-pass">Pass marks</Label>
        <Input id="assign-pass" type="number" min={0} max={1000} value={passMarks} onChange={(e) => setPassMarks(e.target.value)} />
      </div>
      <Button type="submit" disabled={busy || !subjectId}>
        {busy && <Loader2 className="size-4 animate-spin" />} Assign
      </Button>
      <Button type="button" variant="outline" onClick={onCancel}>
        Cancel
      </Button>
    </form>
  );
}
