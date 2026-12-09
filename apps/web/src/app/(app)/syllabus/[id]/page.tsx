'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Download,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  SYLLABUS_TOPIC_STATUS_LABELS,
  SYLLABUS_TOPIC_STATUSES,
  type PublicSyllabus,
  type PublicSyllabusTopic,
  type SyllabusTopicStatus,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';
import { PrintButton } from '@/components/ui/print-button';
import { ProgressBar } from '@/components/syllabus/progress-bar';
import { api, ApiClient, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSchoolName } from '@/lib/settings-context';
import { syllabusTopicStatusClasses } from '@/lib/syllabus';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm';

export default function SyllabusDetailPage() {
  const params = useParams();
  const id = String(params.id);
  const router = useRouter();
  const { user } = useAuth();
  const schoolName = useSchoolName();

  // The API enforces per-syllabus write rights (assigned teacher or class
  // teacher); the UI only gates on role, never as the security control.
  const canManage =
    user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN' || user?.role === 'TEACHER';
  const canDelete = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  const [syllabus, setSyllabus] = useState<PublicSyllabus | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const { confirm, dialog } = useConfirm();
  const toast = useToast();

  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [newTopicStart, setNewTopicStart] = useState('');
  const [newTopicEnd, setNewTopicEnd] = useState('');
  const [addingTopic, setAddingTopic] = useState(false);

  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);
  const [editTopicTitle, setEditTopicTitle] = useState('');
  const [editTopicStart, setEditTopicStart] = useState('');
  const [editTopicEnd, setEditTopicEnd] = useState('');

  const [attachmentTitle, setAttachmentTitle] = useState('');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setSyllabus(await api.getSyllabus(id));
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the syllabus.',
      });
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  function fail(err: unknown, fallback: string) {
    setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : fallback });
  }

  async function handleAddTopic() {
    if (!newTopicTitle.trim()) {
      setNotice({ kind: 'error', message: 'Enter a topic title.' });
      return;
    }
    setAddingTopic(true);
    try {
      await api.addSyllabusTopic(id, {
        title: newTopicTitle.trim(),
        plannedStartDate: newTopicStart || undefined,
        plannedEndDate: newTopicEnd || undefined,
      });
      setNewTopicTitle('');
      setNewTopicStart('');
      setNewTopicEnd('');
      setNotice({ kind: 'success', message: 'Topic added.' });
      await load();
    } catch (err) {
      fail(err, 'Could not add the topic.');
    } finally {
      setAddingTopic(false);
    }
  }

  async function handleTopicStatus(topic: PublicSyllabusTopic, status: SyllabusTopicStatus) {
    try {
      await api.setSyllabusTopicStatus(id, topic.id, { status });
      setNotice({ kind: 'success', message: `“${topic.title}” marked ${SYLLABUS_TOPIC_STATUS_LABELS[status].toLowerCase()}.` });
      await load();
    } catch (err) {
      fail(err, 'Could not change the topic status.');
    }
  }

  async function handleMove(topic: PublicSyllabusTopic, direction: -1 | 1) {
    if (!syllabus) return;
    const index = syllabus.topics.findIndex((t) => t.id === topic.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= syllabus.topics.length) return;
    const order = syllabus.topics.map((t) => t.id);
    const a = order[index];
    const b = order[target];
    if (a === undefined || b === undefined) return;
    order[index] = b;
    order[target] = a;
    try {
      await api.reorderSyllabusTopics(id, { topicIds: order });
      await load();
    } catch (err) {
      fail(err, 'Could not reorder the topics.');
    }
  }

  async function handleSaveTopicEdit(topic: PublicSyllabusTopic) {
    if (!editTopicTitle.trim()) {
      setNotice({ kind: 'error', message: 'Enter a topic title.' });
      return;
    }
    try {
      await api.updateSyllabusTopic(id, topic.id, {
        title: editTopicTitle.trim(),
        plannedStartDate: editTopicStart || null,
        plannedEndDate: editTopicEnd || null,
      });
      setEditingTopicId(null);
      setNotice({ kind: 'success', message: 'Topic updated.' });
      await load();
    } catch (err) {
      fail(err, 'Could not update the topic.');
    }
  }

  async function handleDeleteTopic(topic: PublicSyllabusTopic) {
    if (
      !(await confirm({
        title: `Delete the topic “${topic.title}”?`,
        description: 'The remaining topics are resequenced. This cannot be undone.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    try {
      await api.deleteSyllabusTopic(id, topic.id);
      toast.success('Topic deleted.');
      await load();
    } catch (err) {
      fail(err, 'Could not delete the topic.');
    }
  }

  async function handleUploadAttachment() {
    const file = fileRef.current?.files?.[0];
    if (!attachmentTitle.trim()) {
      setNotice({ kind: 'error', message: 'Enter a title for the attachment.' });
      return;
    }
    if (!file) {
      setNotice({ kind: 'error', message: 'Choose a file to upload.' });
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('title', attachmentTitle.trim());
      form.append('file', file);
      await api.uploadSyllabusAttachment(id, form);
      setAttachmentTitle('');
      if (fileRef.current) fileRef.current.value = '';
      setNotice({ kind: 'success', message: 'Attachment uploaded.' });
      await load();
    } catch (err) {
      fail(err, 'Could not upload the attachment.');
    } finally {
      setUploading(false);
    }
  }

  async function handleDownloadAttachment(attachmentId: string) {
    try {
      ApiClient.saveFile(await api.downloadSyllabusAttachment(id, attachmentId));
    } catch (err) {
      fail(err, 'Could not download the attachment.');
    }
  }

  async function handleDeleteAttachment(attachmentId: string, title: string) {
    if (
      !(await confirm({
        title: `Remove the attachment “${title}”?`,
        description: 'The file itself is kept on record.',
        confirmLabel: 'Remove',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    try {
      await api.deleteSyllabusAttachment(id, attachmentId);
      toast.success('Attachment removed.');
      await load();
    } catch (err) {
      fail(err, 'Could not remove the attachment.');
    }
  }

  async function handleDeleteSyllabus() {
    if (!syllabus) return;
    if (
      !(await confirm({
        title: `Delete the syllabus “${syllabus.title}”?`,
        description: 'It is soft-deleted; its topics stay on record.',
        confirmLabel: 'Delete',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    try {
      await api.deleteSyllabus(id);
      router.push('/syllabus');
    } catch (err) {
      fail(err, 'Could not delete the syllabus.');
    }
  }

  if (loading) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading syllabus…
      </p>
    );
  }

  if (!syllabus) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="size-4" />
        <AlertDescription>{notice?.message ?? 'Syllabus not found.'}</AlertDescription>
      </Alert>
    );
  }

  const { progress } = syllabus;

  return (
    <div className="space-y-6">
      <div className="print-only">
        <p className="text-lg font-bold">{schoolName}</p>
        <p className="text-sm">Syllabus — {syllabus.title}</p>
        <p className="text-xs text-muted-foreground">
          {syllabus.className} · {syllabus.subjectName} ({syllabus.subjectCode}) · {syllabus.termName} ({syllabus.academicYearName}) · Printed{' '}
          {new Date().toLocaleDateString()}
        </p>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3 no-print">
        <div>
          <h1 className="text-2xl font-bold">{syllabus.title}</h1>
          <p className="text-sm text-muted-foreground">
            {syllabus.className} · {syllabus.subjectName} ({syllabus.subjectCode}) · {syllabus.termName} ({syllabus.academicYearName})
          </p>
        </div>
        <div className="flex gap-2">
          <PrintButton label="Print syllabus" />
          {canManage && (
            <Button variant="outline" asChild>
              <Link href={`/syllabus/${id}/edit`}>
                <Pencil className="size-4" /> Edit
              </Link>
            </Button>
          )}
          {canDelete && (
            <Button variant="destructive" onClick={() => void handleDeleteSyllabus()}>
              <Trash2 className="size-4" /> Delete
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'} className="no-print">
          {notice.kind === 'success' ? <CheckCircle2 className="size-4" /> : <AlertTriangle className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}
      {dialog}

      <Card className="print-card">
        <CardHeader>
          <CardTitle>Overview</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {syllabus.description && <p className="text-sm">{syllabus.description}</p>}
          {syllabus.objectives && (
            <p className="text-sm">
              <span className="font-medium">Objectives: </span>
              {syllabus.objectives}
            </p>
          )}
          <div className="max-w-md">
            <ProgressBar
              percent={progress.percent}
              label={`Syllabus completion ${progress.percent}% (${progress.completedTopics} of ${progress.totalTopics} topics done)`}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {progress.completedTopics} of {progress.totalTopics} topics done
              {progress.inProgressTopics > 0 ? ` · ${progress.inProgressTopics} in progress` : ''}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card className="print-card">
        <CardHeader>
          <CardTitle>Topics</CardTitle>
          <CardDescription>Completion is tracked per topic; only the assigned teacher or an admin may change it.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {syllabus.topics.length === 0 ? (
            <p className="text-sm text-muted-foreground">No topics yet — add the first one below.</p>
          ) : (
            <ol className="space-y-3">
              {syllabus.topics.map((topic, index) => (
                <li key={topic.id} className="rounded-md border p-3">
                  {editingTopicId === topic.id ? (
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <Label htmlFor={`topic-title-${topic.id}`}>Title</Label>
                        <Input
                          id={`topic-title-${topic.id}`}
                          value={editTopicTitle}
                          onChange={(e) => setEditTopicTitle(e.target.value)}
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor={`topic-start-${topic.id}`}>Planned start</Label>
                          <Input
                            id={`topic-start-${topic.id}`}
                            type="date"
                            value={editTopicStart}
                            onChange={(e) => setEditTopicStart(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`topic-end-${topic.id}`}>Planned end</Label>
                          <Input
                            id={`topic-end-${topic.id}`}
                            type="date"
                            value={editTopicEnd}
                            onChange={(e) => setEditTopicEnd(e.target.value)}
                          />
                        </div>
                      </div>
                      <div className="flex gap-2 no-print">
                        <Button size="sm" onClick={() => void handleSaveTopicEdit(topic)}>
                          Save
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setEditingTopicId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          <span className="mr-2 text-muted-foreground">{topic.sequence}.</span>
                          {topic.title}
                        </p>
                        {topic.description && <p className="mt-1 text-sm text-muted-foreground">{topic.description}</p>}
                        <p className="mt-1 text-xs text-muted-foreground">
                          {topic.plannedStartDate || topic.plannedEndDate
                            ? `${topic.plannedStartDate ?? '—'} → ${topic.plannedEndDate ?? '—'}`
                            : 'No planned dates'}
                          {topic.completedAt && (
                            <>
                              {' · Completed '}
                              {new Date(topic.completedAt).toLocaleDateString()}
                              {topic.completedByName ? ` by ${topic.completedByName}` : ''}
                            </>
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xs font-medium',
                            syllabusTopicStatusClasses(topic.status),
                          )}
                        >
                          {SYLLABUS_TOPIC_STATUS_LABELS[topic.status]}
                        </span>
                        {canManage && (
                          <div className="flex items-center gap-1 no-print">
                            <select
                              aria-label={`Status of ${topic.title}`}
                              className={SELECT_CLASS}
                              value={topic.status}
                              onChange={(e) =>
                                void handleTopicStatus(topic, e.target.value as SyllabusTopicStatus)
                              }
                            >
                              {SYLLABUS_TOPIC_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {SYLLABUS_TOPIC_STATUS_LABELS[s]}
                                </option>
                              ))}
                            </select>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Move ${topic.title} up`}
                              disabled={index === 0}
                              onClick={() => void handleMove(topic, -1)}
                            >
                              <ArrowUp className="size-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Move ${topic.title} down`}
                              disabled={index === syllabus.topics.length - 1}
                              onClick={() => void handleMove(topic, 1)}
                            >
                              <ArrowDown className="size-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Edit ${topic.title}`}
                              onClick={() => {
                                setEditingTopicId(topic.id);
                                setEditTopicTitle(topic.title);
                                setEditTopicStart(topic.plannedStartDate ?? '');
                                setEditTopicEnd(topic.plannedEndDate ?? '');
                              }}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label={`Delete ${topic.title}`}
                              onClick={() => void handleDeleteTopic(topic)}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}

          {canManage && (
            <div className="rounded-md border p-3 no-print">
              <p className="mb-3 text-sm font-medium">Add a topic</p>
              <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                <div className="space-y-1">
                  <Label htmlFor="new-topic-title">Title</Label>
                  <Input
                    id="new-topic-title"
                    value={newTopicTitle}
                    placeholder="e.g. Nouns and Pronouns"
                    onChange={(e) => setNewTopicTitle(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-topic-start">Planned start (optional)</Label>
                  <Input
                    id="new-topic-start"
                    type="date"
                    value={newTopicStart}
                    onChange={(e) => setNewTopicStart(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="new-topic-end">Planned end (optional)</Label>
                  <Input
                    id="new-topic-end"
                    type="date"
                    value={newTopicEnd}
                    onChange={(e) => setNewTopicEnd(e.target.value)}
                  />
                </div>
              </div>
              <Button size="sm" className="mt-3" disabled={addingTopic} onClick={() => void handleAddTopic()}>
                <Plus className="size-4" /> Add topic
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="print-card">
        <CardHeader>
          <CardTitle>Attachments</CardTitle>
          <CardDescription>Files for this syllabus (JPG, PNG, WebP, PDF, DOC, DOCX, TXT; max 10 MB).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {syllabus.attachments.length === 0 ? (
            <p className="text-sm text-muted-foreground">No attachments yet.</p>
          ) : (
            <ul className="space-y-2">
              {syllabus.attachments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2">
                  <span className="flex min-w-0 items-center gap-2 text-sm">
                    <Paperclip className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium">{a.title}</span>
                    {a.fileName && <span className="truncate text-muted-foreground">({a.fileName})</span>}
                  </span>
                  <span className="flex gap-1 no-print">
                    {a.fileId && (
                      <Button size="sm" variant="outline" onClick={() => void handleDownloadAttachment(a.id)}>
                        <Download className="size-4" /> Download
                      </Button>
                    )}
                    {canManage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${a.title}`}
                        onClick={() => void handleDeleteAttachment(a.id, a.title)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {canManage && (
            <div className="flex flex-wrap items-end gap-2 no-print">
              <div className="min-w-48 flex-1 space-y-1">
                <Label htmlFor="attachment-title">Title</Label>
                <Input
                  id="attachment-title"
                  value={attachmentTitle}
                  placeholder="e.g. Term 2 workbook"
                  onChange={(e) => setAttachmentTitle(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="attachment-file">File</Label>
                <Input id="attachment-file" ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.txt" />
              </div>
              <Button disabled={uploading} onClick={() => void handleUploadAttachment()}>
                <Upload className="size-4" /> {uploading ? 'Uploading…' : 'Upload'}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
