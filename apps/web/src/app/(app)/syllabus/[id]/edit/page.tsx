'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { SyllabusForm, type SyllabusFormValues } from '@/components/syllabus/syllabus-form';
import { api, ApiClientError } from '@/lib/api-client';
import type { PublicSyllabus } from '@sms/shared';

export default function EditSyllabusPage() {
  const params = useParams();
  const id = String(params.id);
  const router = useRouter();

  const [syllabus, setSyllabus] = useState<PublicSyllabus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSyllabus(id)
      .then(setSyllabus)
      .catch((err) => setError(err instanceof ApiClientError ? err.message : 'Could not load the syllabus.'))
      .finally(() => setLoading(false));
  }, [id]);

  async function handleSubmit(values: SyllabusFormValues) {
    setSaving(true);
    try {
      await api.updateSyllabus(id, {
        title: values.title,
        description: values.description || null,
        objectives: values.objectives || null,
      });
      router.push(`/syllabus/${id}`);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading syllabus…
      </p>
    );
  }

  if (error || !syllabus) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>{error ?? 'Syllabus not found.'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Edit syllabus</h1>
        <p className="text-sm text-muted-foreground">
          {syllabus.title} — {syllabus.className} · {syllabus.subjectName} · {syllabus.termName}
        </p>
      </div>
      <SyllabusForm
        initial={{
          classId: syllabus.classId,
          subjectId: syllabus.subjectId,
          termId: syllabus.termId,
          title: syllabus.title,
          description: syllabus.description ?? '',
          objectives: syllabus.objectives ?? '',
        }}
        submitLabel="Save changes"
        onSubmit={handleSubmit}
        saving={saving}
      />
    </div>
  );
}
