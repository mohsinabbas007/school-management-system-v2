'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { SyllabusForm, type SyllabusFormValues } from '@/components/syllabus/syllabus-form';
import { api } from '@/lib/api-client';

export default function NewSyllabusPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);

  async function handleSubmit(values: SyllabusFormValues) {
    setSaving(true);
    try {
      const created = await api.createSyllabus({
        classId: values.classId,
        subjectId: values.subjectId,
        termId: values.termId,
        title: values.title,
        description: values.description || undefined,
        objectives: values.objectives || undefined,
      });
      router.push(`/syllabus/${created.id}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">New syllabus</h1>
        <p className="text-sm text-muted-foreground">
          Create a syllabus for one class, subject and term. Topics are added after the syllabus is created.
        </p>
      </div>
      <SyllabusForm
        initial={{ classId: '', subjectId: '', termId: '', title: '', description: '', objectives: '' }}
        submitLabel="Create syllabus"
        onSubmit={handleSubmit}
        saving={saving}
      />
    </div>
  );
}
