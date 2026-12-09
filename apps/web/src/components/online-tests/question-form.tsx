'use client';

import { useState } from 'react';
import { QUESTION_DIFFICULTIES, QUESTION_TYPES, type CreateOnlineQuestionInput, type PublicClass, type PublicOnlineQuestion, type PublicSubject, type QuestionType, type UpdateOnlineQuestionInput } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AlertTriangle } from 'lucide-react';

export interface QuestionFormValues {
  type: QuestionType;
  prompt: string;
  options: string[];
  correctAnswer: string;
  marks: number;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  topic: string;
}

export interface QuestionFormSubmitValues {
  payload: CreateOnlineQuestionInput | UpdateOnlineQuestionInput;
  classId: string;
  subjectId: string;
}

const selectClass =
  'flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm';

/** Create / edit form for a bank question. MCQ options are editable rows; TRUE_FALSE fixes the options; SHORT takes an expected answer as the marking guide. */
export function QuestionForm({
  initial,
  classes,
  subjects,
  onSubmit,
  submitLabel,
  saving,
}: {
  initial: QuestionFormValues & { classId: string; subjectId: string };
  classes: PublicClass[];
  subjects: PublicSubject[];
  onSubmit: (values: QuestionFormSubmitValues) => Promise<void>;
  submitLabel: string;
  saving: boolean;
}) {
  const [classId, setClassId] = useState(initial.classId);
  const [subjectId, setSubjectId] = useState(initial.subjectId);
  const [type, setType] = useState<QuestionType>(initial.type);
  const [prompt, setPrompt] = useState(initial.prompt);
  const [options, setOptions] = useState<string[]>(initial.options);
  const [correctAnswer, setCorrectAnswer] = useState(initial.correctAnswer);
  const [marks, setMarks] = useState(initial.marks);
  const [difficulty, setDifficulty] = useState(initial.difficulty);
  const [topic, setTopic] = useState(initial.topic);
  const [error, setError] = useState<string | null>(null);

  function setOption(index: number, value: string) {
    setOptions((prev) => prev.map((o, i) => (i === index ? value : o)));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const payload: CreateOnlineQuestionInput = {
        subjectId,
        classId,
        type,
        prompt: prompt.trim(),
        options: type === 'MCQ' ? options.map((o) => o.trim()).filter((o) => o.length > 0) : undefined,
        correctAnswer: type === 'TRUE_FALSE' ? correctAnswer : correctAnswer.trim(),
        marks,
        difficulty,
        topic: topic.trim() || undefined,
      };
      await onSubmit({ payload, classId, subjectId });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the question.');
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="q-class">Class</Label>
          <select id="q-class" className={selectClass} value={classId} onChange={(e) => setClassId(e.target.value)} required>
            <option value="">Choose a class</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="q-subject">Subject</Label>
          <select id="q-subject" className={selectClass} value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
            <option value="">Choose a subject</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="q-type">Type</Label>
          <select
            id="q-type"
            className={selectClass}
            value={type}
            onChange={(e) => {
              const next = e.target.value as QuestionType;
              setType(next);
              if (next === 'TRUE_FALSE') {
                setOptions(['True', 'False']);
                if (correctAnswer !== 'True' && correctAnswer !== 'False') setCorrectAnswer('True');
              }
              if (next === 'SHORT') setOptions([]);
              if (next === 'MCQ' && options.length === 0) setOptions(['', '', '']);
            }}
          >
            {QUESTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {t === 'MCQ' ? 'Multiple choice' : t === 'TRUE_FALSE' ? 'True / False' : 'Short answer'}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="q-marks">Marks</Label>
          <Input id="q-marks" type="number" min={1} max={100} value={marks} onChange={(e) => setMarks(Number(e.target.value))} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="q-difficulty">Difficulty</Label>
          <select id="q-difficulty" className={selectClass} value={difficulty} onChange={(e) => setDifficulty(e.target.value as 'EASY' | 'MEDIUM' | 'HARD')}>
            {QUESTION_DIFFICULTIES.map((d) => (
              <option key={d} value={d}>{d.charAt(0) + d.slice(1).toLowerCase()}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="q-topic">Topic (optional)</Label>
          <Input id="q-topic" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Multiplication" />
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor="q-prompt">Question</Label>
        <textarea
          id="q-prompt"
          className="flex min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Write the question…"
          required
        />
      </div>

      {type === 'MCQ' && (
        <div className="space-y-2">
          <Label>Options (2–6) — pick the correct one</Label>
          {options.map((option, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                type="radio"
                name="correct-option"
                aria-label={`Option ${i + 1} is correct`}
                checked={correctAnswer === option && option.length > 0}
                onChange={() => setCorrectAnswer(option)}
              />
              <Input value={option} onChange={(e) => setOption(i, e.target.value)} placeholder={`Option ${i + 1}`} />
            </div>
          ))}
          <div className="flex gap-2">
            {options.length < 6 && (
              <Button type="button" variant="outline" size="sm" onClick={() => setOptions((prev) => [...prev, ''])}>
                Add option
              </Button>
            )}
            {options.length > 2 && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setOptions((prev) => prev.slice(0, -1))}>
                Remove last
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Select the radio next to the correct option.</p>
        </div>
      )}

      {type === 'TRUE_FALSE' && (
        <div className="space-y-1">
          <Label htmlFor="q-correct-tf">Correct answer</Label>
          <select id="q-correct-tf" className={selectClass} value={correctAnswer} onChange={(e) => setCorrectAnswer(e.target.value)}>
            <option value="True">True</option>
            <option value="False">False</option>
          </select>
        </div>
      )}

      {type === 'SHORT' && (
        <div className="space-y-1">
          <Label htmlFor="q-correct-short">Expected answer (marking guide for the teacher)</Label>
          <textarea
            id="q-correct-short"
            className="flex min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
            value={correctAnswer}
            onChange={(e) => setCorrectAnswer(e.target.value)}
            placeholder="What a full-marks answer looks like…"
            required
          />
          <p className="text-xs text-muted-foreground">Short answers are never auto-marked — a teacher marks them against this guide.</p>
        </div>
      )}

      <Button type="submit" disabled={saving}>{saving ? 'Saving…' : submitLabel}</Button>
    </form>
  );
}

export function emptyQuestionValues(): QuestionFormValues & { classId: string; subjectId: string } {
  return {
    classId: '',
    subjectId: '',
    type: 'MCQ',
    prompt: '',
    options: ['', '', ''],
    correctAnswer: '',
    marks: 1,
    difficulty: 'MEDIUM',
    topic: '',
  };
}

export function questionToValues(q: PublicOnlineQuestion): QuestionFormValues & { classId: string; subjectId: string } {
  return {
    classId: q.classId,
    subjectId: q.subjectId,
    type: q.type,
    prompt: q.prompt,
    options: q.type === 'MCQ' ? q.options : q.type === 'TRUE_FALSE' ? ['True', 'False'] : [],
    correctAnswer: typeof q.correctAnswer === 'string' ? q.correctAnswer : '',
    marks: q.marks,
    difficulty: q.difficulty,
    topic: q.topic ?? '',
  };
}
