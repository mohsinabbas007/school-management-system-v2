/**
 * Unit tests for Module 9 — Syllabus (pure completion maths, no Prisma).
 * Service rules with mocked Prisma live in syllabus.service.spec.ts; full
 * flows against a real database live in test/syllabus.e2e-spec.ts.
 */
import { completionPercent, progressFromTopics, validatePlannedDates, validateReorder } from './syllabus.progress';

describe('completionPercent', () => {
  it('is 0 for an empty syllabus (no topics yet)', () => {
    expect(completionPercent(0, 0)).toBe(0);
  });

  it('is 0 when nothing is done', () => {
    expect(completionPercent(0, 5)).toBe(0);
  });

  it('is 100 when everything is done', () => {
    expect(completionPercent(5, 5)).toBe(100);
  });

  it('rounds to one decimal (1 of 3 → 33.3, 2 of 3 → 66.7)', () => {
    expect(completionPercent(1, 3)).toBe(33.3);
    expect(completionPercent(2, 3)).toBe(66.7);
  });

  it('clamps a completed count above the total to 100', () => {
    expect(completionPercent(6, 5)).toBe(100);
  });
});

describe('progressFromTopics', () => {
  it('derives totals from the topic statuses', () => {
    expect(
      progressFromTopics([
        { status: 'DONE' },
        { status: 'DONE' },
        { status: 'IN_PROGRESS' },
        { status: 'NOT_STARTED' },
      ]),
    ).toEqual({ totalTopics: 4, completedTopics: 2, inProgressTopics: 1, percent: 50 });
  });

  it('is all zeros for an empty syllabus', () => {
    expect(progressFromTopics([])).toEqual({
      totalTopics: 0,
      completedTopics: 0,
      inProgressTopics: 0,
      percent: 0,
    });
  });
});

describe('validateReorder', () => {
  const existing = ['a', 'b', 'c'];

  it('accepts a full permutation', () => {
    expect(validateReorder(existing, ['c', 'a', 'b'])).toBeNull();
  });

  it('rejects a missing topic', () => {
    expect(validateReorder(existing, ['a', 'b'])).toMatch(/every topic/);
  });

  it('rejects an unknown topic id', () => {
    expect(validateReorder(existing, ['a', 'b', 'x'])).toMatch(/does not belong/);
  });

  it('rejects a duplicated topic id', () => {
    expect(validateReorder(existing, ['a', 'a', 'b'])).toMatch(/more than once/);
  });
});

describe('validatePlannedDates', () => {
  it('accepts a valid range and open-ended dates', () => {
    expect(validatePlannedDates('2026-12-01', '2026-12-15')).toBeNull();
    expect(validatePlannedDates('2026-12-01', null)).toBeNull();
    expect(validatePlannedDates(null, '2026-12-15')).toBeNull();
    expect(validatePlannedDates(null, null)).toBeNull();
  });

  it('accepts start equal to end (a one-day topic)', () => {
    expect(validatePlannedDates('2026-12-01', '2026-12-01')).toBeNull();
  });

  it('rejects start after end', () => {
    expect(validatePlannedDates('2026-12-15', '2026-12-01')).toMatch(/on or before/);
  });

  it('rejects an invalid date', () => {
    expect(validatePlannedDates('2026-13-01', null)).toMatch(/not a valid date/);
    expect(validatePlannedDates(null, 'not-a-date')).toMatch(/not a valid date/);
  });
});
