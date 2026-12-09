'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import type { PublicClass, PublicSubject } from '@sms/shared';

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm';
const TEXTAREA_CLASS =
  'flex min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

export interface SyllabusFormValues {
  classId: string;
  subjectId: string;
  termId: string;
  title: string;
  description: string;
  objectives: string;
}

interface YearOption {
  id: string;
  name: string;
  isCurrent: boolean;
  terms: { id: string; name: string; sequence: number }[];
}

/**
 * Shared create/edit form for a syllabus. In edit mode the class, subject
 * and term are fixed (a syllabus belongs to one combination) and shown as
 * read-only text; only title, description and objectives change.
 */
export function SyllabusForm({
  initial,
  submitLabel,
  onSubmit,
  saving,
}: {
  initial: SyllabusFormValues;
  submitLabel: string;
  onSubmit: (values: SyllabusFormValues) => Promise<void>;
  saving: boolean;
}) {
  const [values, setValues] = useState<SyllabusFormValues>(initial);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const [years, setYears] = useState<YearOption[]>([]);
  const [error, setError] = useState<string | null>(null);

  const isEdit = initial.classId !== '' && initial.subjectId !== '' && initial.termId !== '';

  useEffect(() => {
    api.listClasses().then(setClasses).catch(() => undefined);
    api.listSubjects().then(setSubjects).catch(() => undefined);
    api.listPromotionYears().then(setYears).catch(() => undefined);
  }, []);

  const selectedYear = years.find((y) => y.terms.some((t) => t.id === values.termId));
  const selectedClass = classes.find((c) => c.id === values.classId);
  const selectedSubject = subjects.find((s) => s.id === values.subjectId);
  const selectedTerm = years.flatMap((y) => y.terms).find((t) => t.id === values.termId);

  async function handleSubmit() {
    if (!values.classId || !values.subjectId || !values.termId) {
      setError('Choose a class, a subject and a term.');
      return;
    }
    if (!values.title.trim()) {
      setError('Enter a title.');
      return;
    }
    setError(null);
    try {
      await onSubmit({ ...values, title: values.title.trim() });
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not save the syllabus.');
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{isEdit ? 'Edit syllabus' : 'New syllabus'}</CardTitle>
        <CardDescription>
          One syllabus per class, subject and term — creating a second one for the same combination is not allowed.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {isEdit ? (
          <div className="rounded-md bg-muted p-3 text-sm">
            <span className="font-medium">{selectedClass?.name ?? values.classId}</span>
            {' · '}
            <span>{selectedSubject?.name ?? values.subjectId}</span>
            {' · '}
            <span>{selectedTerm?.name ?? values.termId}</span>
            {selectedYear && <span className="text-muted-foreground"> ({selectedYear.name})</span>}
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="syllabus-class">Class</Label>
              <select
                id="syllabus-class"
                className={SELECT_CLASS}
                value={values.classId}
                onChange={(e) => setValues({ ...values, classId: e.target.value })}
              >
                <option value="">Choose a class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="syllabus-subject">Subject</Label>
              <select
                id="syllabus-subject"
                className={SELECT_CLASS}
                value={values.subjectId}
                onChange={(e) => setValues({ ...values, subjectId: e.target.value })}
              >
                <option value="">Choose a subject</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="syllabus-term">Term</Label>
              <select
                id="syllabus-term"
                className={SELECT_CLASS}
                value={values.termId}
                onChange={(e) => setValues({ ...values, termId: e.target.value })}
              >
                <option value="">Choose a term</option>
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
          </div>
        )}

        <div className="space-y-1">
          <Label htmlFor="syllabus-title">Title</Label>
          <Input
            id="syllabus-title"
            value={values.title}
            placeholder="e.g. English — Term 2"
            onChange={(e) => setValues({ ...values, title: e.target.value })}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="syllabus-description">Description (optional)</Label>
          <textarea
            id="syllabus-description"
            className={TEXTAREA_CLASS}
            rows={3}
            value={values.description}
            placeholder="What this syllabus covers."
            onChange={(e) => setValues({ ...values, description: e.target.value })}
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="syllabus-objectives">Objectives (optional)</Label>
          <textarea
            id="syllabus-objectives"
            className={TEXTAREA_CLASS}
            rows={3}
            value={values.objectives}
            placeholder="What pupils should be able to do by the end of the term."
            onChange={(e) => setValues({ ...values, objectives: e.target.value })}
          />
        </div>

        <div className="flex gap-2">
          <Button type="button" onClick={() => void handleSubmit()} disabled={saving}>
            {saving ? 'Saving…' : submitLabel}
          </Button>
          <Button type="button" variant="outline" asChild>
            <Link href="/syllabus">Cancel</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
