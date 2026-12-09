import type { SyllabusTopicStatus } from '@sms/shared';

/** Badge colours for a syllabus topic status (shared by the syllabus pages). */
export function syllabusTopicStatusClasses(status: SyllabusTopicStatus): string {
  switch (status) {
    case 'DONE':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400';
    case 'IN_PROGRESS':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-400';
    case 'NOT_STARTED':
    default:
      return 'bg-muted text-muted-foreground';
  }
}
