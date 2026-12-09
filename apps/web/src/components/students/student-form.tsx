'use client';

import { useEffect, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Loader2, Plus, Trash2 } from 'lucide-react';
import {
  BLOOD_GROUPS,
  BLOOD_GROUP_LABELS,
  GENDERS,
  GENDER_LABELS,
  GUARDIAN_RELATIONSHIPS,
  GUARDIAN_RELATIONSHIP_LABELS,
  createStudentSchema,
  type CreateStudentInput,
  type PublicClass,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError, type CreateStudentResult } from '@/lib/api-client';

/**
 * Admission form (create). Used by /students/new. Guardians are a
 * sub-form (up to 4); ticking "Create parent login" generates a random
 * temporary password that is shown once after the student is created.
 */
export function StudentForm({ onDone, onCancel }: { onDone: (result: CreateStudentResult) => void; onCancel: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [classesError, setClassesError] = useState(false);

  const {
    register,
    handleSubmit,
    control,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<CreateStudentInput>({
    resolver: zodResolver(createStudentSchema),
    defaultValues: {
      gender: 'MALE',
      enrollment: { classId: '', sectionId: '' },
      guardians: [],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: 'guardians' });
  const classId = watch('enrollment.classId');
  const selectedClass = classes.find((c) => c.id === classId);
  const sections = selectedClass?.sections ?? [];

  useEffect(() => {
    api
      .listClasses()
      .then(setClasses)
      .catch(() => setClassesError(true));
  }, []);

  useEffect(() => {
    // A new class resets the section choice.
    setValue('enrollment.sectionId', '');
  }, [classId, setValue]);

  async function onSubmit(values: CreateStudentInput) {
    setError(null);
    try {
      const result = await api.createStudent({
        ...values,
        email: values.email || undefined,
        phone: values.phone || undefined,
        address: values.address || undefined,
        admissionNo: values.admissionNo || undefined,
        admissionDate: values.admissionDate || undefined,
        bloodGroup: values.bloodGroup || undefined,
        guardians: (values.guardians ?? []).map((g) => ({
          ...g,
          phone: g.phone || undefined,
          email: g.email || undefined,
          occupation: g.occupation || undefined,
          address: g.address || undefined,
        })),
      });
      onDone(result);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not admit the student.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Student details</CardTitle>
        <CardDescription>
          The admission number is generated automatically when left blank. Guardians can be added now
          or later from the student profile.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 sm:grid-cols-2" noValidate>
          {error && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertTriangle className="size-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {classesError && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertTriangle className="size-4" />
              <AlertDescription>Could not load classes — create classes first, then admit students.</AlertDescription>
            </Alert>
          )}

          <Field label="First name" error={errors.firstName?.message}>
            <Input {...register('firstName')} placeholder="Ayesha" />
          </Field>
          <Field label="Last name" error={errors.lastName?.message}>
            <Input {...register('lastName')} placeholder="Khan" />
          </Field>
          <Field label="Date of birth" error={errors.dateOfBirth?.message}>
            <Input type="date" {...register('dateOfBirth')} />
          </Field>
          <Field label="Gender" error={errors.gender?.message}>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              {...register('gender')}
            >
              {GENDERS.map((g) => (
                <option key={g} value={g}>
                  {GENDER_LABELS[g]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Blood group (optional)" error={errors.bloodGroup?.message}>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
              {...register('bloodGroup', { setValueAs: (v) => (v === '' ? undefined : v) })}
              defaultValue=""
            >
              <option value="">Not recorded</option>
              {BLOOD_GROUPS.map((b) => (
                <option key={b} value={b}>
                  {BLOOD_GROUP_LABELS[b]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Admission number (optional)" error={errors.admissionNo?.message}>
            <Input {...register('admissionNo')} placeholder="Auto-generated, e.g. ADM-2026-0001" />
          </Field>
          <Field label="Email (optional)" error={errors.email?.message}>
            <Input type="email" {...register('email')} placeholder="student@example.com" />
          </Field>
          <Field label="Phone (optional)" error={errors.phone?.message}>
            <Input {...register('phone')} placeholder="+966 …" />
          </Field>
          <Field label="Address (optional)" error={errors.address?.message}>
            <Input {...register('address')} placeholder="Street, city" />
          </Field>
          <Field label="Admission date (optional)" error={errors.admissionDate?.message}>
            <Input type="date" {...register('admissionDate')} />
          </Field>

          <div className="sm:col-span-2">
            <h3 className="mb-2 text-sm font-semibold">Enrolment</h3>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Class" error={errors.enrollment?.classId?.message}>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  {...register('enrollment.classId')}
                  defaultValue=""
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
              </Field>
              <Field label="Section" error={errors.enrollment?.sectionId?.message}>
                <select
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  {...register('enrollment.sectionId')}
                  defaultValue=""
                  disabled={!classId}
                >
                  <option value="" disabled>
                    Choose a section…
                  </option>
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.studentCount}/{s.capacity})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Roll number (optional)" error={errors.enrollment?.rollNo?.message}>
                <Input
                  type="number"
                  min={1}
                  max={999}
                  placeholder="Auto-assigned"
                  {...register('enrollment.rollNo', {
                    setValueAs: (v) => (v === '' || v === null ? undefined : Number(v)),
                  })}
                />
              </Field>
            </div>
          </div>

          <div className="sm:col-span-2">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold">Guardians</h3>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={fields.length >= 4}
                onClick={() =>
                  append({ name: '', relationship: 'FATHER', isPrimary: fields.length === 0, canPickup: true })
                }
              >
                <Plus className="size-4" /> Add guardian
              </Button>
            </div>
            {fields.length === 0 && (
              <p className="text-sm text-muted-foreground">No guardians yet — add at least a primary contact.</p>
            )}
            <div className="space-y-4">
              {fields.map((field, index) => (
                <div key={field.id} className="grid gap-4 rounded-md border p-4 sm:grid-cols-2">
                  <Field label="Guardian name" error={errors.guardians?.[index]?.name?.message}>
                    <Input {...register(`guardians.${index}.name`)} placeholder="Ahmed Khan" />
                  </Field>
                  <Field label="Relationship" error={errors.guardians?.[index]?.relationship?.message}>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                      {...register(`guardians.${index}.relationship`)}
                    >
                      {GUARDIAN_RELATIONSHIPS.map((r) => (
                        <option key={r} value={r}>
                          {GUARDIAN_RELATIONSHIP_LABELS[r]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Phone (optional)" error={errors.guardians?.[index]?.phone?.message}>
                    <Input {...register(`guardians.${index}.phone`)} placeholder="+966 …" />
                  </Field>
                  <Field label="Email (optional)" error={errors.guardians?.[index]?.email?.message}>
                    <Input type="email" {...register(`guardians.${index}.email`)} placeholder="parent@example.com" />
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" {...register(`guardians.${index}.isPrimary`)} className="size-4" />
                    Primary contact
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" {...register(`guardians.${index}.canPickup`)} className="size-4" />
                    Allowed to pick up
                  </label>
                  <label className="flex items-center gap-2 text-sm sm:col-span-2">
                    <input type="checkbox" {...register(`guardians.${index}.createLogin`)} className="size-4" />
                    Create a parent login for this guardian (needs an email; a temporary password is
                    shown once after admission)
                  </label>
                  <div className="sm:col-span-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => remove(index)}>
                      <Trash2 className="size-4" /> Remove guardian
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" disabled={isSubmitting || classes.length === 0}>
              {isSubmitting && <Loader2 className="size-4 animate-spin" />} Admit student
            </Button>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {children}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
