'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiClientError } from '@/lib/api-client';
import type { PublicClass, PublicOnlineQuestion, PublicSubject } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';
import { QuestionForm, emptyQuestionValues, questionToValues, type QuestionFormSubmitValues } from '@/components/online-tests/question-form';
import { questionTypeClasses } from '@/lib/online-tests';
import { AlertTriangle, ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';

const selectClass =
  'flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm';

/** Question bank: list + filters, create form, edit and delete. Staff only — students never reach this page (the API returns 403). */
export default function QuestionBankPage() {
  const [questions, setQuestions] = useState<PublicOnlineQuestion[]>([]);
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [subjects, setSubjects] = useState<PublicSubject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [showCreate, setShowCreate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<PublicOnlineQuestion | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const { confirm, dialog } = useConfirm();
  const toast = useToast();
  const pageSize = 20;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [result, classList, subjectList] = await Promise.all([
        api.listOnlineQuestions({
          search: search || undefined,
          classId: classFilter || undefined,
          subjectId: subjectFilter || undefined,
          type: (typeFilter || undefined) as PublicOnlineQuestion['type'] | undefined,
          difficulty: (difficultyFilter || undefined) as PublicOnlineQuestion['difficulty'] | undefined,
          sort: 'createdAt',
          order: 'desc',
          page,
          pageSize,
        }),
        api.listClasses(),
        api.listSubjects(),
      ]);
      setQuestions(result.data);
      setTotal(result.meta.total);
      setClasses(classList);
      setSubjects(subjectList);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load the question bank.');
    } finally {
      setLoading(false);
    }
  }, [search, classFilter, subjectFilter, typeFilter, difficultyFilter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(values: QuestionFormSubmitValues) {
    setSaving(true);
    try {
      await api.createOnlineQuestion(values.payload as Parameters<typeof api.createOnlineQuestion>[0]);
      setShowCreate(false);
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function handleEdit(values: QuestionFormSubmitValues) {
    if (!editing) return;
    setSaving(true);
    try {
      await api.updateOnlineQuestion(editing.id, values.payload);
      setEditing(null);
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
    try {
      await api.deleteOnlineQuestion(id);
      toast.success('Question deleted.');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not delete the question.');
    } finally {
      setDeletingId(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/tests" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" /> Online Tests
          </Link>
          <h1 className="text-2xl font-bold">Question bank</h1>
          <p className="text-sm text-muted-foreground">
            Questions per subject and class. Multiple choice and true/false are marked automatically; short answers are marked by a teacher.
          </p>
        </div>
        <Button onClick={() => { setShowCreate((v) => !v); setEditing(null); }}>
          <Plus className="mr-2 size-4" /> New question
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {dialog}

      {showCreate && (
        <Card>
          <CardHeader>
            <CardTitle>New question</CardTitle>
          </CardHeader>
          <CardContent>
            <QuestionForm
              initial={emptyQuestionValues()}
              classes={classes}
              subjects={subjects}
              onSubmit={handleCreate}
              submitLabel="Create question"
              saving={saving}
            />
          </CardContent>
        </Card>
      )}

      {editing && (
        <Card>
          <CardHeader>
            <CardTitle>Edit question</CardTitle>
          </CardHeader>
          <CardContent>
            <QuestionForm
              initial={questionToValues(editing)}
              classes={classes}
              subjects={subjects}
              onSubmit={handleEdit}
              submitLabel="Save changes"
              saving={saving}
            />
            <Button variant="ghost" className="mt-2" onClick={() => setEditing(null)}>Cancel</Button>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-52 flex-1 space-y-1">
              <Label htmlFor="q-search">Search</Label>
              <Input id="q-search" placeholder="Question text or topic…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="q-class-filter">Class</Label>
              <select id="q-class-filter" className={selectClass} value={classFilter} onChange={(e) => { setClassFilter(e.target.value); setPage(1); }}>
                <option value="">All classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="q-subject-filter">Subject</Label>
              <select id="q-subject-filter" className={selectClass} value={subjectFilter} onChange={(e) => { setSubjectFilter(e.target.value); setPage(1); }}>
                <option value="">All subjects</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="q-type-filter">Type</Label>
              <select id="q-type-filter" className={selectClass} value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}>
                <option value="">All types</option>
                <option value="MCQ">Multiple choice</option>
                <option value="TRUE_FALSE">True / False</option>
                <option value="SHORT">Short answer</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="q-diff-filter">Difficulty</Label>
              <select id="q-diff-filter" className={selectClass} value={difficultyFilter} onChange={(e) => { setDifficultyFilter(e.target.value); setPage(1); }}>
                <option value="">All difficulties</option>
                <option value="EASY">Easy</option>
                <option value="MEDIUM">Medium</option>
                <option value="HARD">Hard</option>
              </select>
            </div>
          </div>

          {loading ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading questions…</p>
          ) : questions.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No questions match these filters.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="py-2 pr-2 font-medium">Question</th>
                      <th className="py-2 pr-2 font-medium">Type</th>
                      <th className="py-2 pr-2 font-medium">Class / Subject</th>
                      <th className="py-2 pr-2 font-medium">Marks</th>
                      <th className="py-2 pr-2 font-medium">Difficulty</th>
                      <th className="py-2 pr-2 font-medium">Topic</th>
                      <th className="py-2 font-medium">Used in</th>
                      <th className="py-2 font-medium" />
                    </tr>
                  </thead>
                  <tbody>
                    {questions.map((q) => (
                      <tr key={q.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 font-medium">{q.prompt}</td>
                        <td className="py-2 pr-2">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${questionTypeClasses(q.type)}`}>
                            {q.type === 'MCQ' ? 'Multiple choice' : q.type === 'TRUE_FALSE' ? 'True / False' : 'Short answer'}
                          </span>
                        </td>
                        <td className="py-2 pr-2 text-muted-foreground">{q.className} · {q.subjectName}</td>
                        <td className="py-2 pr-2">{q.marks}</td>
                        <td className="py-2 pr-2 text-muted-foreground">{q.difficulty.charAt(0) + q.difficulty.slice(1).toLowerCase()}</td>
                        <td className="py-2 pr-2 text-muted-foreground">{q.topic ?? '—'}</td>
                        <td className="py-2 pr-2 text-muted-foreground">{q.usedInTests} test{q.usedInTests === 1 ? '' : 's'}</td>
                        <td className="py-2">
                          <div className="flex justify-end gap-1">
                            <Button variant="ghost" size="sm" onClick={() => { setEditing(q); setShowCreate(false); }}>
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={deletingId === q.id}
                              onClick={() => {
                                void (async () => {
                                  const usedNote =
                                    q.usedInTests > 0
                                      ? ` It is used in ${q.usedInTests} test(s) — it will be removed from draft tests only.`
                                      : '';
                                  if (
                                    await confirm({
                                      title: 'Delete this question?',
                                      description: usedNote || 'This cannot be undone.',
                                      confirmLabel: 'Delete',
                                      variant: 'destructive',
                                    })
                                  ) {
                                    void handleDelete(q.id);
                                  }
                                })();
                              }}
                            >
                              <Trash2 className="size-4 text-destructive" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between text-sm text-muted-foreground">
                <span>{total} question{total === 1 ? '' : 's'}</span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                  <span>Page {page} of {totalPages}</span>
                  <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
