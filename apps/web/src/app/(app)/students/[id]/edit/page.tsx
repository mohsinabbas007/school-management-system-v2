'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  BLOOD_GROUPS,
  BLOOD_GROUP_LABELS,
  GENDERS,
  GENDER_LABELS,
  STUDENT_STATUSES,
  STUDENT_STATUS_LABELS,
  updateStudentSchema,
  type UpdateStudentInput,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError, type StudentDetail } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';

/** Edit a student profile (details only — enrolment changes live on the profile page). */
export default function EditStudentPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const { user } = useAuth();
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<UpdateStudentInput>({ resolver: zodResolver(updateStudentSchema) });

  useEffect(() => {
    api
      .getStudent(id)
      .then((s) => {
        setStudent(s);
        reset({
          firstName: s.firstName,
          lastName: s.lastName,
          dateOfBirth: s.dateOfBirth,
          gender: s.gender,
          placeOfBirth: s.placeOfBirth ?? undefined,
          religion: s.religion ?? undefined,
          bloodGroup: s.bloodGroup ?? undefined,
          email: s.email ?? undefined,
          phone: s.phone ?? undefined,
          address: s.address ?? undefined,
          previousSchool: s.previousSchool ?? undefined,
          transportRoute: s.transportRoute ?? undefined,
          remarks: s.remarks ?? undefined,
          admissionDate: s.admissionDate,
          status: s.status,
        });
      })
      .catch((err: unknown) => {
        setError(err instanceof ApiClientError ? err.message : 'Could not load the student.');
      })
      .finally(() => setLoading(false));
  }, [id, reset]);

  async function onSubmit(values: UpdateStudentInput) {
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateStudent(id, {
        ...values,
        email: values.email ?? null,
        phone: values.phone ?? null,
        address: values.address ?? null,
        bloodGroup: values.bloodGroup ?? null,
        placeOfBirth: values.placeOfBirth ?? null,
        religion: values.religion ?? null,
        previousSchool: values.previousSchool ?? null,
        transportRoute: values.transportRoute ?? null,
        remarks: values.remarks ?? null,
      });
      setNotice(`Updated ${updated.firstName} ${updated.lastName}.`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update the student.');
    }
  }

  if (!canManage) {
    return (
      <Alert variant="destructive">
        <AlertDescription>Only Super Admin and Principal / Admin edit students.</AlertDescription>
      </Alert>
    );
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
        <AlertDescription>{error ?? 'Student not found.'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">
          Edit {student.firstName} {student.lastName}
        </h2>
        <p className="text-muted-foreground">{student.admissionNo}</p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert variant="success">
          <CheckCircle2 className="size-4" />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>Class, section and guardians are managed from the student profile.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 sm:grid-cols-2" noValidate>
            <Field label="First name" error={errors.firstName?.message}>
              <Input {...register('firstName')} />
            </Field>
            <Field label="Last name" error={errors.lastName?.message}>
              <Input {...register('lastName')} />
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
            <Field label="Place of birth" error={errors.placeOfBirth?.message}>
              <Input
                {...register('placeOfBirth', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Religion" error={errors.religion?.message}>
              <Input
                {...register('religion', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Blood group" error={errors.bloodGroup?.message}>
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
            <Field label="Admission date" error={errors.admissionDate?.message}>
              <Input type="date" {...register('admissionDate')} />
            </Field>
            <Field label="Email" error={errors.email?.message}>
              <Input
                type="email"
                {...register('email', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Phone" error={errors.phone?.message}>
              <Input
                {...register('phone', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Address" error={errors.address?.message}>
              <Input
                {...register('address', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Previous school" error={errors.previousSchool?.message}>
              <Input
                {...register('previousSchool', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Transport route" error={errors.transportRoute?.message}>
              <Input
                {...register('transportRoute', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Reference / Remarks" error={errors.remarks?.message}>
              <Input
                {...register('remarks', { setValueAs: (v) => (v === '' ? null : v) })}
                placeholder="Leave blank to clear"
              />
            </Field>
            <Field label="Status" error={errors.status?.message}>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                {...register('status')}
              >
                {STUDENT_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STUDENT_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting && <Loader2 className="size-4 animate-spin" />} Save changes
              </Button>
              <Button type="button" variant="outline" onClick={() => router.push(`/students/${id}`)}>
                Back to profile
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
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
