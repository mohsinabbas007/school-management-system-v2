import type { SyllabusProgress, SyllabusTopicStatus } from '@sms/shared';

/**
 * Syllabus completion maths (Module 9) — pure functions, no Prisma.
 *
 * Completion is always derived from the topics, never stored as a mutable
 * percentage that can drift: percent = DONE topics / total topics, rounded
 * to one decimal. An empty syllabus (no topics yet) is 0%, not undefined.
 */

export function completionPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  if (completed <= 0) return 0;
  if (completed >= total) return 100;
  return Math.round((completed / total) * 1000) / 10;
}

export function progressFromTopics(
  topics: { status: SyllabusTopicStatus }[],
): SyllabusProgress {
  const totalTopics = topics.length;
  const completedTopics = topics.filter((t) => t.status === 'DONE').length;
  const inProgressTopics = topics.filter((t) => t.status === 'IN_PROGRESS').length;
  return {
    totalTopics,
    completedTopics,
    inProgressTopics,
    percent: completionPercent(completedTopics, totalTopics),
  };
}

/**
 * Validate a reorder request: the new order must list every existing topic
 * id exactly once — no missing topics, no extras, no duplicates.
 * Returns an error message, or null when the order is valid.
 */
export function validateReorder(existingIds: string[], newOrder: string[]): string | null {
  if (newOrder.length !== existingIds.length) {
    return 'The new order must list every topic exactly once';
  }
  const seen = new Set<string>();
  for (const id of newOrder) {
    if (seen.has(id)) return 'The new order lists a topic more than once';
    seen.add(id);
    if (!existingIds.includes(id)) return 'The new order lists a topic that does not belong to this syllabus';
  }
  return null;
}

/** Validate planned dates: both must be real YYYY-MM-DD dates, start <= end. */
export function validatePlannedDates(
  start: string | undefined | null,
  end: string | undefined | null,
): string | null {
  const parse = (value: string): Date | null => {
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  };
  let startDate: Date | null = null;
  let endDate: Date | null = null;
  if (start) {
    startDate = parse(start);
    if (!startDate) return 'plannedStartDate is not a valid date';
  }
  if (end) {
    endDate = parse(end);
    if (!endDate) return 'plannedEndDate is not a valid date';
  }
  if (startDate && endDate && startDate > endDate) {
    return 'plannedStartDate must be on or before plannedEndDate';
  }
  return null;
}
