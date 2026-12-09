'use client';

import { useEffect, useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangle,
  GraduationCap,
  Loader2,
  MessageCircle,
  Plus,
  Printer,
  Trash2,
  Upload,
  User,
  Users,
} from 'lucide-react';
import {
  BLOOD_GROUPS,
  BLOOD_GROUP_LABELS,
  GENDERS,
  GENDER_LABELS,
  GUARDIAN_RELATIONSHIPS,
  GUARDIAN_RELATIONSHIP_LABELS,
  admissionWhatsAppMessage,
  buildWaLink,
  createStudentSchema,
  formatMoney,
  type CreateStudentInput,
  type PublicClass,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PrintHeader } from '@/components/ui/print-header';
import { api, ApiClientError, type CreateStudentResult } from '@/lib/api-client';
import { useSettings } from '@/lib/settings-context';

/**
 * Admission form (create). Used by /students/new. Grouped like the
 * reference "New Student Admission" screen: Student Details, Parent &
 * Contact, Academic & Fee Details — with Save Admission / Print Form /
 * Send on WhatsApp.
 *
 * Admission-time money (Phase 7) flows into the real fee engine, it is
 * never silently dropped:
 * - a Discount Amount (%) creates a Discount record for the student
 *   (valid 12 months from admission; adjust the dates later from
 *   Fees → Discounts);
 * - a Monthly Fee lower than the class structure creates a FIXED
 *   discount for the difference, a higher one is added as a line on
 *   the first invoice;
 * - Admission / Books / Uniform / Sports / Other charges are added as
 *   line items on the first invoice for the admission month (generated
 *   per-student when it does not exist yet).
 * Campus is deliberately NOT a field: the school is single-campus and
 * there is no campus model — a field with nowhere to store its value
 * would silently drop what the admin typed (see docs/phase-7.md).
 */
export function StudentForm({
  onDone,
  onCancel,
}: {
  onDone: (result: CreateStudentResult, warnings: string[]) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [classesError, setClassesError] = useState(false);
  const [structures, setStructures] = useState<{ components: { name: string; amountMinor: number; isOptional: boolean }[] }[]>([]);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);

  // ── Admission-time fee fields (local state — not part of the student
  //    schema; they flow into the fee engine after the student is created).
  const [monthlyFee, setMonthlyFee] = useState('');
  const [discountAmount, setDiscountAmount] = useState('');
  const [discountPercent, setDiscountPercent] = useState('');
  const [admissionFee, setAdmissionFee] = useState('');
  const [booksFee, setBooksFee] = useState('');
  const [uniformFee, setUniformFee] = useState('');
  const [sportsFund, setSportsFund] = useState('');
  const [otherCharges, setOtherCharges] = useState('');
  const [feeNote, setFeeNote] = useState<string | null>(null);

  const { settings } = useSettings();
  const currency = settings?.currency ?? 'PKR';
  const schoolName = settings?.schoolName ?? 'Qaid E Azam Model School';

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
  const watched = watch();
  const guardians = watch('guardians') ?? [];

  // Mandatory (monthly) total of the selected class's fee structure.
  const structureMonthlyMinor = useMemo(() => {
    const structure = structures[0];
    if (!structure) return null;
    return structure.components.filter((c) => !c.isOptional).reduce((sum, c) => sum + c.amountMinor, 0);
  }, [structures]);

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

  useEffect(() => {
    // Prefill the monthly fee from the class fee structure; the admin
    // can still override it (the difference becomes a discount or an
    // adjustment line — see onSubmit).
    if (!classId) {
      setStructures([]);
      setMonthlyFee('');
      return;
    }
    let cancelled = false;
    api
      .listFeeStructures({ classId })
      .then((rows) => {
        if (cancelled) return;
        setStructures(rows);
        const total = rows[0]?.components
          .filter((c) => !c.isOptional)
          .reduce((sum, c) => sum + c.amountMinor, 0);
        setMonthlyFee(total !== undefined && total !== null ? (total / 100).toFixed(2) : '');
      })
      .catch(() => {
        if (!cancelled) setStructures([]);
      });
    return () => {
      cancelled = true;
    };
  }, [classId]);

  // Print the filled admission form (paper view), then clear the flag.
  useEffect(() => {
    if (!printing) return;
    const t = window.setTimeout(() => window.print(), 60);
    const clear = () => setPrinting(false);
    window.addEventListener('afterprint', clear);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('afterprint', clear);
    };
  }, [printing]);

  function handlePhoto(file: File | undefined) {
    setPhotoError(null);
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setPhotoError('Photo is too large (max 2 MB).');
      return;
    }
    if (file.type !== 'image/jpeg' && file.type !== 'image/png') {
      setPhotoError('Photo must be a JPG or PNG image.');
      return;
    }
    if (photoPreview) URL.revokeObjectURL(photoPreview);
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
  }

  /** Father's WhatsApp (else primary guardian's) for the wa.me link. */
  const fatherGuardian = guardians.find((g) => g.relationship === 'FATHER') ?? guardians.find((g) => g.isPrimary) ?? guardians[0];
  const fatherNumber = fatherGuardian?.whatsapp?.trim() || fatherGuardian?.phone?.trim() || null;
  const selectedClassName = selectedClass?.name ?? '';
  const monthlyFeeMinor = parseMoney(monthlyFee);
  const whatsappLink = buildWaLink(
    fatherNumber,
    admissionWhatsAppMessage({
      schoolName,
      studentName: `${watched.firstName ?? ''} ${watched.lastName ?? ''}`.trim() || 'New student',
      admissionNo: watched.admissionNo?.trim() ? watched.admissionNo.trim() : '(auto-generated)',
      className: selectedClassName || '(class not chosen yet)',
      sectionName: sections.find((s) => s.id === watched.enrollment?.sectionId)?.name ?? '',
      monthlyFeeMinor: monthlyFeeMinor ?? 0,
      currency,
    }),
  );

  async function onSubmit(values: CreateStudentInput) {
    setError(null);
    setFeeNote(null);
    const discountAmt = parseMoney(discountAmount);
    const discountPct = discountPercent.trim() === '' ? null : Number(discountPercent);
    if (discountAmt !== null && discountPct !== null) {
      setError('Enter either a discount amount or a discount %, not both.');
      return;
    }
    if (discountPct !== null && (!Number.isFinite(discountPct) || discountPct <= 0 || discountPct > 100)) {
      setError('Discount % must be between 1 and 100.');
      return;
    }
    const warnings: string[] = [];
    try {
      const result = await api.createStudent({
        ...values,
        email: values.email || undefined,
        phone: values.phone || undefined,
        address: values.address || undefined,
        religion: values.religion || undefined,
        placeOfBirth: values.placeOfBirth || undefined,
        previousSchool: values.previousSchool || undefined,
        transportRoute: values.transportRoute || undefined,
        remarks: values.remarks || undefined,
        admissionNo: values.admissionNo || undefined,
        admissionDate: values.admissionDate || undefined,
        bloodGroup: values.bloodGroup || undefined,
        guardians: (values.guardians ?? []).map((g) => ({
          ...g,
          phone: g.phone || undefined,
          email: g.email || undefined,
          cnic: g.cnic || undefined,
          whatsapp: g.whatsapp || undefined,
          occupation: g.occupation || undefined,
          address: g.address || undefined,
        })),
      });

      // ── Photo (best effort — a failed upload never fails admission).
      if (photoFile) {
        try {
          await api.uploadStudentPhoto(result.id, photoFile);
        } catch {
          warnings.push('Photo could not be uploaded — add it later from the student profile.');
        }
      }

      // ── Admission-time money → the fee engine (best effort per step;
      //    every failure is reported, never swallowed).
      const admissionDate = values.admissionDate ?? new Date().toISOString().slice(0, 10);
      const admissionMonth = admissionDate.slice(0, 7);
      const validTo = addMonths(admissionDate, 12);
      const oneTime: { description: string; amountMinor: number }[] = [
        { description: 'Admission Fee', amountMinor: parseMoney(admissionFee) ?? 0 },
        { description: 'Books Fee', amountMinor: parseMoney(booksFee) ?? 0 },
        { description: 'Uniform Fee', amountMinor: parseMoney(uniformFee) ?? 0 },
        { description: 'Sports Fund', amountMinor: parseMoney(sportsFund) ?? 0 },
        { description: 'Other Charges', amountMinor: parseMoney(otherCharges) ?? 0 },
      ].filter((c) => c.amountMinor > 0);

      const enteredMonthly = monthlyFeeMinor;
      let monthlyDiscountMinor = 0;
      let monthlyExtraMinor = 0;
      if (enteredMonthly !== null && structureMonthlyMinor !== null) {
        if (enteredMonthly < structureMonthlyMinor) monthlyDiscountMinor = structureMonthlyMinor - enteredMonthly;
        else if (enteredMonthly > structureMonthlyMinor) monthlyExtraMinor = enteredMonthly - structureMonthlyMinor;
      }

      // Discounts first, so the first invoice already includes them.
      const discountCreations: { type: 'FIXED' | 'PERCENT'; value: number; reason: string }[] = [];
      if (discountAmt !== null && discountAmt > 0) {
        discountCreations.push({ type: 'FIXED', value: discountAmt, reason: 'Admission discount' });
      } else if (discountPct !== null && discountPct > 0) {
        discountCreations.push({ type: 'PERCENT', value: Math.round(discountPct), reason: 'Admission discount' });
      }
      if (monthlyDiscountMinor > 0) {
        discountCreations.push({
          type: 'FIXED',
          value: monthlyDiscountMinor,
          reason: 'Monthly fee adjustment (admission)',
        });
      }
      for (const d of discountCreations) {
        try {
          await api.createDiscount({
            studentId: result.id,
            type: d.type,
            value: d.value,
            reason: d.reason,
            validFrom: admissionDate,
            validTo,
          });
        } catch (err) {
          warnings.push(
            `Discount (${d.reason}) could not be saved: ${err instanceof ApiClientError ? err.message : 'unknown error'}. Add it later from Fees → Discounts.`,
          );
        }
      }

      // One-time charges (and a higher monthly fee) go on the first
      // invoice for the admission month, generated per-student.
      const charges = [...oneTime];
      if (monthlyExtraMinor > 0) {
        charges.push({ description: 'Monthly fee adjustment', amountMinor: monthlyExtraMinor });
      }
      if (charges.length > 0) {
        try {
          const generated = await api.generateInvoices({
            studentId: result.id,
            classId: values.enrollment.classId,
            period: admissionMonth,
          });
          const invoiceId = generated.invoiceIds[0];
          if (!invoiceId) {
            warnings.push(
              `The ${admissionMonth} invoice could not be generated (no fee structure for this class yet?) — the admission charges (${charges.map((c) => c.description).join(', ')}) were not added. Add them later from the student's fee page.`,
            );
          } else {
            for (const charge of charges) {
              try {
                await api.addInvoiceItem(invoiceId, {
                  description: charge.description,
                  amountMinor: charge.amountMinor,
                  sourceType: 'FEE',
                });
              } catch (err) {
                warnings.push(
                  `${charge.description} could not be added to the first invoice: ${err instanceof ApiClientError ? err.message : 'unknown error'}.`,
                );
              }
            }
          }
        } catch (err) {
          warnings.push(
            `The first invoice could not be generated: ${err instanceof ApiClientError ? err.message : 'unknown error'}. The admission charges were not added — add them later from the student's fee page.`,
          );
        }
      }
      if (discountCreations.length > 0 && charges.length === 0) {
        setFeeNote('Discount saved — it applies to invoices generated from this month onward.');
      }
      onDone(result, warnings);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not admit the student.');
    }
  }

  return (
    <>
      {/* Paper admission form — prints only when "Print Form" is used. */}
      {printing && (
        <div className="print-only">
          <PrintHeader
            title="Student Admission Form"
            subtitle={`${schoolName} · ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`}
          />
          <AdmissionPrintView values={watched} guardians={guardians} className={selectedClassName} monthlyFee={monthlyFee} currency={currency} />
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="no-print space-y-6" noValidate>
        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {classesError && (
          <Alert variant="destructive">
            <AlertTriangle className="size-4" />
            <AlertDescription>Could not load classes — create classes first, then admit students.</AlertDescription>
          </Alert>
        )}
        {feeNote && (
          <Alert>
            <AlertDescription>{feeNote}</AlertDescription>
          </Alert>
        )}

        {/* ── Student Details ─────────────────────────────────────────── */}
        <Card className="overflow-hidden">
          <CardHeader className="border-b bg-muted/40 pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
                <User className="size-4" />
              </span>
              Student Details
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 pt-5 sm:grid-cols-3">
            <Field label="Student Name" error={errors.firstName?.message} required>
              <Input {...register('firstName')} placeholder="Ayesha" />
            </Field>
            <Field label="Last Name" error={errors.lastName?.message} required>
              <Input {...register('lastName')} placeholder="Khan" />
            </Field>
            <Field label="Gender" error={errors.gender?.message} required>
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
            <Field label="Date of Birth" error={errors.dateOfBirth?.message} required>
              <Input type="date" {...register('dateOfBirth')} />
            </Field>
            <Field label="Place of Birth" error={errors.placeOfBirth?.message}>
              <Input {...register('placeOfBirth')} placeholder="Lahore" />
            </Field>
            <Field label="Religion" error={errors.religion?.message}>
              <Input {...register('religion')} placeholder="Islam" />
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
            <Field label="Email (optional)" error={errors.email?.message}>
              <Input type="email" {...register('email')} placeholder="student@example.com" />
            </Field>
            <Field label="Phone (optional)" error={errors.phone?.message}>
              <Input {...register('phone')} placeholder="+92 …" />
            </Field>
            <div className="space-y-2 sm:col-span-3">
              <Label>Student Photo</Label>
              <div className="flex items-center gap-4">
                {photoPreview ? (
                  <img src={photoPreview} alt="Student photo preview" className="size-20 rounded-xl border object-cover" />
                ) : (
                  <span className="flex size-20 items-center justify-center rounded-xl border border-dashed bg-muted text-xs text-muted-foreground">
                    No photo
                  </span>
                )}
                <div className="space-y-1">
                  <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm hover:bg-accent/10">
                    <Upload className="size-4" /> Upload Student Photo
                    <input
                      type="file"
                      accept="image/jpeg,image/png"
                      className="hidden"
                      onChange={(e) => handlePhoto(e.target.files?.[0])}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">JPG or PNG, max 2 MB. Saved with the admission.</p>
                  {photoError && (
                    <p className="text-sm text-destructive" role="alert">{photoError}</p>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── Parent & Contact ────────────────────────────────────────── */}
        <Card className="overflow-hidden">
          <CardHeader className="border-b bg-muted/40 pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
                <Users className="size-4" />
              </span>
              Parent &amp; Contact
            </CardTitle>
            <CardDescription>
              Father / mother details, ID card and WhatsApp numbers. Add a second guardian
              with relationship Mother for the mother&apos;s WhatsApp.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 pt-5">
            <div className="flex items-center justify-between">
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
              {fields.map((field, index) => {
                // Labels follow the row's relationship, so a Mother row asks
                // for "Mother WhatsApp" (the reference form's field) and a
                // Father row for "Father WhatsApp" — one WhatsApp number
                // per guardian, stored on the guardian row.
                const rel = watch(`guardians.${index}.relationship`);
                const who = rel === 'FATHER' ? 'Father' : rel === 'MOTHER' ? 'Mother' : 'Guardian';
                return (
                <div key={field.id} className="grid gap-4 rounded-lg border p-4 sm:grid-cols-3">
                  <Field label={`${who} Name`} error={errors.guardians?.[index]?.name?.message} required>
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
                  <Field label={`${who} ID Card (CNIC)`} error={errors.guardians?.[index]?.cnic?.message}>
                    <Input {...register(`guardians.${index}.cnic`)} placeholder="12345-1234567-0" />
                  </Field>
                  <Field label={`${who} Email`} error={errors.guardians?.[index]?.email?.message}>
                    <Input type="email" {...register(`guardians.${index}.email`)} placeholder="parent@example.com" />
                  </Field>
                  <Field label={`${who} WhatsApp`} error={errors.guardians?.[index]?.whatsapp?.message}>
                    <Input {...register(`guardians.${index}.whatsapp`)} placeholder="+92 300 0000000" />
                  </Field>
                  <Field label="Phone (optional)" error={errors.guardians?.[index]?.phone?.message}>
                    <Input {...register(`guardians.${index}.phone`)} placeholder="+92 …" />
                  </Field>
                  <Field label="Occupation (optional)" error={errors.guardians?.[index]?.occupation?.message}>
                    <Input {...register(`guardians.${index}.occupation`)} placeholder="Teacher" />
                  </Field>
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" {...register(`guardians.${index}.isPrimary`)} className="size-4" />
                      Primary contact
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" {...register(`guardians.${index}.canPickup`)} className="size-4" />
                      Allowed to pick up
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" {...register(`guardians.${index}.createLogin`)} className="size-4" />
                      Create a parent login (needs an email; temporary password shown once)
                    </label>
                  </div>
                  <div className="sm:col-span-3">
                    <Button type="button" variant="ghost" size="sm" onClick={() => remove(index)}>
                      <Trash2 className="size-4" /> Remove guardian
                    </Button>
                  </div>
                </div>
                );
              })}
            </div>
            <Field label="Home Address" error={errors.address?.message}>
              <Input {...register('address')} placeholder="Street, area, city" />
            </Field>
          </CardContent>
        </Card>

        {/* ── Academic & Fee Details ──────────────────────────────────── */}
        <Card className="overflow-hidden">
          <CardHeader className="border-b bg-muted/40 pb-4">
            <CardTitle className="flex items-center gap-2 text-base">
              <span className="flex size-8 items-center justify-center rounded-lg bg-accent/15 text-accent">
                <GraduationCap className="size-4" />
              </span>
              Academic &amp; Fee Details
            </CardTitle>
            <CardDescription>
              Class, admission date and the fee the student will pay. One-time charges are
              added to the first invoice for the admission month.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 pt-5 sm:grid-cols-3">
            <Field label="Admission No. (auto)" error={errors.admissionNo?.message}>
              <Input {...register('admissionNo')} placeholder="Auto-generated, e.g. ADM-2026-0001" />
            </Field>
            <Field label="Class" error={errors.enrollment?.classId?.message} required>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                {...register('enrollment.classId')}
                defaultValue=""
              >
                <option value="" disabled>
                  Select Class…
                </option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Section" error={errors.enrollment?.sectionId?.message} required>
              <select
                className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                {...register('enrollment.sectionId')}
                defaultValue=""
                disabled={!classId}
              >
                <option value="" disabled>
                  Select Section…
                </option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.studentCount}/{s.capacity})
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Admission Date" error={errors.admissionDate?.message}>
              <Input type="date" {...register('admissionDate')} />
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
            <Field label={`Monthly Fee (${currency})`} error={undefined}>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={monthlyFee}
                onChange={(e) => setMonthlyFee(e.target.value)}
                placeholder={structureMonthlyMinor !== null ? formatMoney(structureMonthlyMinor, currency) : 'Select a class first'}
              />
              <p className="text-xs text-muted-foreground">
                {structureMonthlyMinor !== null
                  ? 'Prefilled from the class fee structure. A lower value creates a discount for the difference; a higher one is added to the first invoice.'
                  : 'Choose a class to load its monthly fee.'}
              </p>
            </Field>
            <Field label={`Discount Amount (${currency})`} error={undefined}>
              <Input type="number" min="0" step="0.01" value={discountAmount} onChange={(e) => setDiscountAmount(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="Discount %" error={undefined}>
              <Input type="number" min="0" max="100" step="0.01" value={discountPercent} onChange={(e) => setDiscountPercent(e.target.value)} placeholder="0" />
              <p className="text-xs text-muted-foreground">Enter either an amount or a %, not both. Valid 12 months from admission.</p>
            </Field>
            <Field label={`Admission Fee (${currency})`} error={undefined}>
              <Input type="number" min="0" step="0.01" value={admissionFee} onChange={(e) => setAdmissionFee(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label={`Books Fee (${currency})`} error={undefined}>
              <Input type="number" min="0" step="0.01" value={booksFee} onChange={(e) => setBooksFee(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label={`Uniform Fee (${currency})`} error={undefined}>
              <Input type="number" min="0" step="0.01" value={uniformFee} onChange={(e) => setUniformFee(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label={`Sports Fund (${currency})`} error={undefined}>
              <Input type="number" min="0" step="0.01" value={sportsFund} onChange={(e) => setSportsFund(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label={`Other Charges (${currency})`} error={undefined}>
              <Input type="number" min="0" step="0.01" value={otherCharges} onChange={(e) => setOtherCharges(e.target.value)} placeholder="0.00" />
            </Field>
            <Field label="Transport Route" error={errors.transportRoute?.message}>
              <Input {...register('transportRoute')} placeholder="Route 3 — Gulberg" />
            </Field>
            <Field label="Previous School" error={errors.previousSchool?.message}>
              <Input {...register('previousSchool')} placeholder="Previous school name" />
            </Field>
            <div className="space-y-2 sm:col-span-3">
              <Label>Reference / Remarks</Label>
              <textarea
                {...register('remarks')}
                rows={3}
                placeholder="Reference, remarks…"
                className="flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              />
              {errors.remarks && (
                <p className="text-sm text-destructive" role="alert">{errors.remarks.message}</p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* ── Actions ─────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center justify-center gap-3 pb-2">
          <Button type="submit" disabled={isSubmitting || classes.length === 0} size="lg" className="min-w-40 bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-700">
            {isSubmitting && <Loader2 className="size-4 animate-spin" />} Save Admission
          </Button>
          <Button type="button" variant="secondary" size="lg" onClick={() => setPrinting(true)}>
            <Printer className="size-4" /> Print Form
          </Button>
          {whatsappLink ? (
            <a
              href={whatsappLink}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-11 items-center gap-2 rounded-md bg-emerald-600 px-6 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700"
            >
              <MessageCircle className="size-4" /> Send on WhatsApp
            </a>
          ) : (
            <Button type="button" size="lg" disabled title="Add a guardian WhatsApp number first">
              <MessageCircle className="size-4" /> Send on WhatsApp
            </Button>
          )}
          <Button type="button" variant="outline" size="lg" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </>
  );
}

function parseMoney(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const minor = Math.round(parseFloat(trimmed) * 100);
  return Number.isFinite(minor) && minor >= 0 ? minor : null;
}

function addMonths(dateStr: string, months: number): string {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + months;
  const day = d.getUTCDate();
  const out = new Date(Date.UTC(year, month, 1));
  const lastDay = new Date(Date.UTC(out.getUTCFullYear(), out.getUTCMonth() + 1, 0)).getUTCDate();
  out.setUTCDate(Math.min(day, lastDay));
  return out.toISOString().slice(0, 10);
}

function Field({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label>
        {label}
        {required ? ' *' : ''}
      </Label>
      {children}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Paper admission form — printed by "Print Form" (print-only). */
function AdmissionPrintView({
  values,
  guardians,
  className,
  monthlyFee,
  currency,
}: {
  values: CreateStudentInput;
  guardians: CreateStudentInput['guardians'];
  className: string;
  monthlyFee: string;
  currency: string;
}) {
  const rows: [string, string][] = [
    ['Student Name', `${values.firstName ?? ''} ${values.lastName ?? ''}`.trim()],
    ['Date of Birth', values.dateOfBirth ?? ''],
    ['Gender', values.gender ?? ''],
    ['Place of Birth', values.placeOfBirth ?? ''],
    ['Religion', values.religion ?? ''],
    ['Blood Group', values.bloodGroup ?? ''],
    ['Email', values.email ?? ''],
    ['Phone', values.phone ?? ''],
    ['Home Address', values.address ?? ''],
    ['Admission No.', values.admissionNo?.trim() ? values.admissionNo.trim() : 'Auto-generated'],
    ['Admission Date', values.admissionDate ?? ''],
    ['Class', className],
    ['Monthly Fee', monthlyFee.trim() !== '' ? formatMoney(parseMoney(monthlyFee) ?? 0, currency) : ''],
    ['Transport Route', values.transportRoute ?? ''],
    ['Previous School', values.previousSchool ?? ''],
    ['Reference / Remarks', values.remarks ?? ''],
  ];
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">Student Details</h3>
        <table className="w-full">
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <td className="w-44 py-1 font-semibold">{label}</td>
                <td className="py-1">{value || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">Parent &amp; Contact</h3>
        {(guardians ?? []).length === 0 ? (
          <p>No guardians entered.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr>
                <th>Name</th>
                <th>Relationship</th>
                <th>CNIC</th>
                <th>WhatsApp</th>
                <th>Email</th>
              </tr>
            </thead>
            <tbody>
              {(guardians ?? []).map((g, i) => (
                <tr key={i}>
                  <td>{g.name || '—'}</td>
                  <td>{g.relationship}</td>
                  <td>{g.cnic || '—'}</td>
                  <td>{g.whatsapp || g.phone || '—'}</td>
                  <td>{g.email || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <div className="flex justify-between pt-8">
        <p>____________________<br />Parent / Guardian Signature</p>
        <p>____________________<br />School Office</p>
      </div>
    </div>
  );
}
