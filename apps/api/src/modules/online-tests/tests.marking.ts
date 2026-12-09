/**
 * Online Tests marking engine — pure functions for the Module 10 maths.
 *
 * Everything here is deterministic and side-effect free so it can be unit
 * tested without a database. The service (online-tests.service.ts) is the
 * only caller: it feeds these functions DB rows and writes their outputs.
 *
 * Rules (architecture §10, §12 and docs/module-10-online-tests.md):
 * - Timing uses the server clock. The attempt deadline is
 *   min(startedAt + durationMinutes, test.closesAt); the client timer is
 *   display-only.
 * - A stored test status goes stale as time passes, so the effective
 *   status is derived on read: SCHEDULED reads as ACTIVE once its window
 *   opens and as CLOSED once it passes; ACTIVE reads as CLOSED once the
 *   window passes. A read never mutates the stored row.
 * - Objective questions (MCQ, TRUE_FALSE) auto-mark on submit: the
 *   answer equals the correct answer → full marks, else 0. SHORT answers
 *   are never auto-compared; a teacher marks them (0..question.marks).
 * - Score is the sum of marksAwarded over an attempt's answers (unmarked
 *   SHORT answers contribute 0 until marked). Percent is score / maxScore
 *   × 100, rounded half-up to 2 decimals.
 * - A student sees their score immediately after submitting, but the
 *   correct answers only after the test closes.
 */
import type { OnlineTestStatus, QuestionType } from '@sms/shared';

/** Percent to 2 decimal places, half-up (via Number.toFixed). */
export function percentOf(obtained: number, max: number): number {
  if (max <= 0) return 0;
  return Number(((obtained / max) * 100).toFixed(2));
}

/**
 * Effective status of a test at `now` (default: now). DRAFT and CLOSED are
 * stored truths; SCHEDULED/ACTIVE are adjusted for the window so a test
 * whose window opened reads ACTIVE and one whose window passed reads
 * CLOSED — without any write.
 */
export function effectiveTestStatus(
  stored: OnlineTestStatus,
  opensAt: Date,
  closesAt: Date,
  now: Date = new Date(),
): OnlineTestStatus {
  if (stored === 'DRAFT' || stored === 'CLOSED') return stored;
  if (now > closesAt) return 'CLOSED';
  if (now < opensAt) return 'SCHEDULED';
  return 'ACTIVE';
}

/** A test is takable exactly when its effective status is ACTIVE. */
export function isTestOpenNow(
  stored: OnlineTestStatus,
  opensAt: Date,
  closesAt: Date,
  now: Date = new Date(),
): boolean {
  return effectiveTestStatus(stored, opensAt, closesAt, now) === 'ACTIVE';
}

/**
 * Server-computed attempt deadline: the earlier of (startedAt + duration)
 * and the test's closing time, so an attempt can never outlive the test.
 */
export function computeDeadline(startedAt: Date, durationMinutes: number, closesAt: Date): Date {
  const byDuration = new Date(startedAt.getTime() + durationMinutes * 60_000);
  return byDuration <= closesAt ? byDuration : closesAt;
}

/** Seconds left on an attempt at `now` (never negative). */
export function remainingSeconds(expiresAt: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
}

/** Options stored for a question type. TRUE_FALSE is always ["True", "False"]; SHORT has none. */
export function normalizeOptions(type: QuestionType, options: unknown): string[] {
  if (type === 'TRUE_FALSE') return ['True', 'False'];
  if (type === 'SHORT') return [];
  return Array.isArray(options) ? options.filter((o): o is string => typeof o === 'string') : [];
}

/**
 * Validate a question's content for its type. Returns an error message or
 * null when valid. (The service calls this on create and on update.)
 */
export function validateQuestionContent(type: QuestionType, options: unknown, correctAnswer: unknown): string | null {
  if (type === 'MCQ') {
    if (!Array.isArray(options) || options.length < 2 || options.length > 6) {
      return 'A multiple-choice question needs 2–6 options';
    }
    if (options.some((o) => typeof o !== 'string' || o.trim().length === 0)) {
      return 'Every option must be a non-empty string';
    }
    if (typeof correctAnswer !== 'string' || !options.includes(correctAnswer)) {
      return 'The correct answer must be one of the options';
    }
    return null;
  }
  if (type === 'TRUE_FALSE') {
    if (correctAnswer !== 'True' && correctAnswer !== 'False') {
      return 'The correct answer for a True / False question must be "True" or "False"';
    }
    return null;
  }
  // SHORT: the correct answer is the expected answer — a marking guide for
  // the teacher, never auto-compared.
  if (typeof correctAnswer !== 'string' || correctAnswer.trim().length === 0) {
    return 'A short-answer question needs an expected answer (used as the marking guide)';
  }
  return null;
}

/**
 * Validate a student's saved answer for a question type. `null` means
 * "clear the answer" and is always valid. Returns an error message or
 * null when valid.
 */
export function validateAnswer(type: QuestionType, options: string[], answer: unknown): string | null {
  if (answer === null || answer === undefined) return null;
  if (type === 'MCQ') {
    if (typeof answer !== 'string' || !options.includes(answer)) {
      return 'The answer must be one of the options';
    }
    return null;
  }
  if (type === 'TRUE_FALSE') {
    if (answer !== 'True' && answer !== 'False') {
      return 'The answer must be "True" or "False"';
    }
    return null;
  }
  if (typeof answer !== 'string' || answer.length > 5000) {
    return 'A short answer must be text of at most 5000 characters';
  }
  return null;
}

/**
 * Auto-mark one objective answer. Returns null for SHORT (never
 * auto-marked). MCQ / TRUE_FALSE: exact match with the correct answer
 * earns full marks, anything else earns 0.
 */
export function markObjectiveAnswer(
  type: QuestionType,
  answer: unknown,
  correctAnswer: unknown,
  marks: number,
): { isCorrect: boolean; marksAwarded: number } | null {
  if (type === 'SHORT') return null;
  const isCorrect = answer === correctAnswer;
  return { isCorrect, marksAwarded: isCorrect ? marks : 0 };
}

/** One answer's contribution to an attempt's score (unmarked answers count 0). */
export interface ScorableAnswer {
  marksAwarded: number | null;
}

/** Attempt score = sum of marksAwarded over its answers. */
export function scoreAttempt(answers: ScorableAnswer[]): number {
  return answers.reduce((sum, a) => sum + (a.marksAwarded ?? 0), 0);
}

/** Score bands for the class report distribution (percent ranges). */
export const SCORE_BANDS = [
  { band: '0–39', min: 0, max: 39.99 },
  { band: '40–59', min: 40, max: 59.99 },
  { band: '60–79', min: 60, max: 79.99 },
  { band: '80–100', min: 80, max: 100 },
] as const;

/** Distribution of percents across the four score bands. */
export function distribution(percents: number[]): { band: string; count: number }[] {
  return SCORE_BANDS.map(({ band, min, max }) => ({
    band,
    count: percents.filter((p) => p >= min && p <= max).length,
  }));
}

export interface ItemAnalysisInput {
  type: QuestionType;
  answers: { isCorrect: boolean | null; marksAwarded: number | null }[];
}

export interface ItemAnalysisOutput {
  /** Answers submitted (a saved answer, including an empty short answer). */
  answered: number;
  correct: number;
  /** % correct over answered objective questions; null for SHORT. */
  percentCorrect: number | null;
  /** SHORT only: average marks awarded over marked answers; null when none marked. */
  averageMarks: number | null;
  /** SHORT answers still waiting for a teacher to mark them. */
  pendingManual: number;
}

/** Item analysis for one question: how many answered, how many correct, and (SHORT) the marking backlog. */
export function analyzeQuestion(input: ItemAnalysisInput): ItemAnalysisOutput {
  const answered = input.answers.length;
  const correct = input.answers.filter((a) => a.isCorrect === true).length;
  const pendingManual =
    input.type === 'SHORT' ? input.answers.filter((a) => a.marksAwarded === null).length : 0;
  const markedShort =
    input.type === 'SHORT' ? input.answers.filter((a) => a.marksAwarded !== null) : [];
  const averageMarks =
    markedShort.length > 0
      ? Number((markedShort.reduce((s, a) => s + (a.marksAwarded ?? 0), 0) / markedShort.length).toFixed(2))
      : null;
  return {
    answered,
    correct,
    percentCorrect: input.type === 'SHORT' ? null : answered > 0 ? percentOf(correct, answered) : 0,
    averageMarks,
    pendingManual,
  };
}

/**
 * Shuffle a list of ids (Fisher–Yates). `rand` is injectable so tests can
 * use a fixed sequence; the default is Math.random. The result is always a
 * permutation of the input — never a subset, never a duplicate.
 */
export function shuffleIds(ids: string[], rand: () => number = Math.random): string[] {
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}
