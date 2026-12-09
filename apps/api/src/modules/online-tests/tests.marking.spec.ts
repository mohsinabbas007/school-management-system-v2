/**
 * Unit tests for the Module 10 marking engine — pure functions, no database.
 * Timing, auto-marking, scoring, distribution and item analysis live here;
 * full flows against a real database live in test/online-tests.e2e-spec.ts.
 */
import {
  analyzeQuestion,
  computeDeadline,
  distribution,
  effectiveTestStatus,
  isTestOpenNow,
  markObjectiveAnswer,
  normalizeOptions,
  percentOf,
  remainingSeconds,
  scoreAttempt,
  shuffleIds,
  validateAnswer,
  validateQuestionContent,
} from './tests.marking';

const OPENS = new Date('2026-12-08T08:00:00.000Z');
const CLOSES = new Date('2026-12-08T10:00:00.000Z');

describe('percentOf', () => {
  it('rounds half-up to 2 decimals and guards a zero denominator', () => {
    expect(percentOf(1, 3)).toBe(33.33);
    expect(percentOf(2, 3)).toBe(66.67);
    expect(percentOf(0, 0)).toBe(0);
    expect(percentOf(5, 5)).toBe(100);
  });
});

describe('effectiveTestStatus', () => {
  it('keeps DRAFT and CLOSED as stored truths', () => {
    expect(effectiveTestStatus('DRAFT', OPENS, CLOSES, new Date('2026-12-08T09:00:00Z'))).toBe('DRAFT');
    expect(effectiveTestStatus('CLOSED', OPENS, CLOSES, new Date('2026-12-08T09:00:00Z'))).toBe('CLOSED');
  });

  it('reads SCHEDULED as ACTIVE inside the window and CLOSED after it', () => {
    expect(effectiveTestStatus('SCHEDULED', OPENS, CLOSES, new Date('2026-12-08T07:00:00Z'))).toBe('SCHEDULED');
    expect(effectiveTestStatus('SCHEDULED', OPENS, CLOSES, new Date('2026-12-08T08:00:00Z'))).toBe('ACTIVE');
    expect(effectiveTestStatus('SCHEDULED', OPENS, CLOSES, new Date('2026-12-08T09:30:00Z'))).toBe('ACTIVE');
    expect(effectiveTestStatus('SCHEDULED', OPENS, CLOSES, new Date('2026-12-08T10:00:01Z'))).toBe('CLOSED');
  });

  it('reads ACTIVE as SCHEDULED before the window and CLOSED after it', () => {
    expect(effectiveTestStatus('ACTIVE', OPENS, CLOSES, new Date('2026-12-08T07:00:00Z'))).toBe('SCHEDULED');
    expect(effectiveTestStatus('ACTIVE', OPENS, CLOSES, new Date('2026-12-08T09:00:00Z'))).toBe('ACTIVE');
    expect(effectiveTestStatus('ACTIVE', OPENS, CLOSES, new Date('2026-12-08T11:00:00Z'))).toBe('CLOSED');
  });

  it('isTestOpenNow is true exactly inside the window', () => {
    expect(isTestOpenNow('SCHEDULED', OPENS, CLOSES, new Date('2026-12-08T09:00:00Z'))).toBe(true);
    expect(isTestOpenNow('SCHEDULED', OPENS, CLOSES, new Date('2026-12-08T07:00:00Z'))).toBe(false);
    expect(isTestOpenNow('DRAFT', OPENS, CLOSES, new Date('2026-12-08T09:00:00Z'))).toBe(false);
    expect(isTestOpenNow('ACTIVE', OPENS, CLOSES, new Date('2026-12-08T10:00:01Z'))).toBe(false);
  });
});

describe('computeDeadline and remainingSeconds', () => {
  it('picks the earlier of duration-end and test close', () => {
    const start = new Date('2026-12-08T09:00:00.000Z');
    // 30 min from 09:00 is 09:30, before the 10:00 close.
    expect(computeDeadline(start, 30, CLOSES)).toEqual(new Date('2026-12-08T09:30:00.000Z'));
    // 120 min from 09:00 is 11:00, after the 10:00 close — the close wins.
    expect(computeDeadline(start, 120, CLOSES)).toEqual(CLOSES);
  });

  it('remainingSeconds never goes negative', () => {
    expect(remainingSeconds(new Date('2026-12-08T10:00:00Z'), new Date('2026-12-08T09:59:30Z'))).toBe(30);
    expect(remainingSeconds(new Date('2026-12-08T10:00:00Z'), new Date('2026-12-08T10:00:01Z'))).toBe(0);
  });
});

describe('normalizeOptions', () => {
  it('fixes TRUE_FALSE options and clears SHORT options', () => {
    expect(normalizeOptions('TRUE_FALSE', ['Yes', 'No'])).toEqual(['True', 'False']);
    expect(normalizeOptions('SHORT', ['a'])).toEqual([]);
    expect(normalizeOptions('MCQ', ['A', 'B'])).toEqual(['A', 'B']);
  });
});

describe('validateQuestionContent', () => {
  it('accepts valid content for every type', () => {
    expect(validateQuestionContent('MCQ', ['3', '4', '5'], '4')).toBeNull();
    expect(validateQuestionContent('TRUE_FALSE', [], 'True')).toBeNull();
    expect(validateQuestionContent('SHORT', [], 'Water boils at 100°C at sea level.')).toBeNull();
  });

  it('rejects MCQ content problems', () => {
    expect(validateQuestionContent('MCQ', ['Only one'], 'Only one')).toMatch(/2–6 options/);
    expect(validateQuestionContent('MCQ', ['A', 'B'], 'C')).toMatch(/must be one of the options/);
    expect(validateQuestionContent('MCQ', ['A', ''], 'A')).toMatch(/non-empty/);
  });

  it('rejects bad TRUE_FALSE and SHORT content', () => {
    expect(validateQuestionContent('TRUE_FALSE', [], 'Maybe')).toMatch(/"True" or "False"/);
    expect(validateQuestionContent('SHORT', [], '')).toMatch(/expected answer/);
    expect(validateQuestionContent('SHORT', [], 42)).toMatch(/expected answer/);
  });
});

describe('validateAnswer', () => {
  it('null clears any answer', () => {
    expect(validateAnswer('MCQ', ['A', 'B'], null)).toBeNull();
  });

  it('checks the answer against the question type', () => {
    expect(validateAnswer('MCQ', ['A', 'B'], 'B')).toBeNull();
    expect(validateAnswer('MCQ', ['A', 'B'], 'C')).toMatch(/one of the options/);
    expect(validateAnswer('TRUE_FALSE', ['True', 'False'], 'True')).toBeNull();
    expect(validateAnswer('TRUE_FALSE', ['True', 'False'], 'Yes')).toMatch(/"True" or "False"/);
    expect(validateAnswer('SHORT', [], 'Some text')).toBeNull();
    expect(validateAnswer('SHORT', [], 'x'.repeat(5001))).toMatch(/at most 5000/);
  });
});

describe('markObjectiveAnswer and scoreAttempt', () => {
  it('marks objective answers exactly and never auto-marks SHORT', () => {
    expect(markObjectiveAnswer('MCQ', 'B', 'B', 2)).toEqual({ isCorrect: true, marksAwarded: 2 });
    expect(markObjectiveAnswer('MCQ', 'A', 'B', 2)).toEqual({ isCorrect: false, marksAwarded: 0 });
    expect(markObjectiveAnswer('TRUE_FALSE', 'True', 'True', 1)).toEqual({ isCorrect: true, marksAwarded: 1 });
    expect(markObjectiveAnswer('SHORT', 'anything', 'anything', 3)).toBeNull();
  });

  it('sums marksAwarded, counting unmarked answers as 0', () => {
    expect(scoreAttempt([{ marksAwarded: 2 }, { marksAwarded: null }, { marksAwarded: 0 }])).toBe(2);
    expect(scoreAttempt([])).toBe(0);
  });
});

describe('distribution', () => {
  it('buckets percents into the four bands', () => {
    expect(distribution([100, 85, 79.5, 60, 59, 40, 39, 0])).toEqual([
      { band: '0–39', count: 2 },
      { band: '40–59', count: 2 },
      { band: '60–79', count: 2 },
      { band: '80–100', count: 2 },
    ]);
    expect(distribution([])).toEqual([
      { band: '0–39', count: 0 },
      { band: '40–59', count: 0 },
      { band: '60–79', count: 0 },
      { band: '80–100', count: 0 },
    ]);
  });
});

describe('analyzeQuestion', () => {
  it('computes % correct for objective questions', () => {
    expect(
      analyzeQuestion({
        type: 'MCQ',
        answers: [
          { isCorrect: true, marksAwarded: 1 },
          { isCorrect: false, marksAwarded: 0 },
          { isCorrect: true, marksAwarded: 1 },
          { isCorrect: false, marksAwarded: 0 },
        ],
      }),
    ).toEqual({ answered: 4, correct: 2, percentCorrect: 50, averageMarks: null, pendingManual: 0 });
  });

  it('reports SHORT marking state instead of % correct', () => {
    expect(
      analyzeQuestion({
        type: 'SHORT',
        answers: [
          { isCorrect: true, marksAwarded: 3 },
          { isCorrect: false, marksAwarded: 1 },
          { isCorrect: null, marksAwarded: null },
        ],
      }),
    ).toEqual({ answered: 3, correct: 1, percentCorrect: null, averageMarks: 2, pendingManual: 1 });
  });

  it('handles no answers', () => {
    expect(analyzeQuestion({ type: 'MCQ', answers: [] })).toEqual({
      answered: 0,
      correct: 0,
      percentCorrect: 0,
      averageMarks: null,
      pendingManual: 0,
    });
  });
});

describe('shuffleIds', () => {
  it('returns a permutation of the input (same ids, no duplicates)', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const shuffled = shuffleIds(ids);
    expect([...shuffled].sort()).toEqual([...ids].sort());
    expect(shuffled).toHaveLength(ids.length);
    expect(shuffleIds([])).toEqual([]);
    expect(shuffleIds(['only'])).toEqual(['only']);
  });

  it('is deterministic for a fixed random sequence', () => {
    const fixed = () => 0; // always swaps with index 0
    expect(shuffleIds(['a', 'b', 'c'], fixed)).toEqual(shuffleIds(['a', 'b', 'c'], fixed));
  });
});
