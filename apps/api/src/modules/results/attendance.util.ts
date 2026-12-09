/**
 * Attendance summaries for Module 5 (report cards and promotion).
 *
 * The semantics match Module 3 exactly: a SchoolDay row wins, dates
 * without a row fall back to the Mon–Sat rule (Sunday is the weekly
 * holiday), and the percentage counts
 * PRESENT + LATE over working days (attendancePercentage from the
 * attendance service, 1 decimal). Working days are counted from the
 * calendar, so a student with no marks on a holiday is not penalised.
 */
import type { Prisma, PrismaClient } from '@prisma/client';
import {
  attendancePercentage,
  parseDateString,
  toDateString,
} from '../attendance/attendance.service';

export interface AttendanceSummary {
  workingDays: number;
  present: number;
  absent: number;
  late: number;
  leave: number;
  /** Null when there are no working days in the range. */
  percent: number | null;
}

function isWeekdayWorking(date: Date): boolean {
  const day = date.getUTCDay();
  return day !== 0;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

/**
 * Attendance for one enrolment over a date range (inclusive, YYYY-MM-DD).
 * `prisma` accepts the plain client or a transaction client.
 */
export async function attendanceSummaryForEnrollment(
  prisma: PrismaClient | Prisma.TransactionClient,
  academicYearId: string,
  enrollmentId: string,
  from: string,
  to: string,
): Promise<AttendanceSummary> {
  const fromDate = parseDateString(from);
  const toDate = parseDateString(to);
  const rows = await prisma.schoolDay.findMany({
    where: { academicYearId, date: { gte: fromDate, lte: toDate } },
  });
  const byDate = new Map(rows.map((r) => [toDateString(r.date), r.isWorkingDay]));
  const working = new Map<string, boolean>();
  for (let d = fromDate; d <= toDate; d = addDays(d, 1)) {
    const ds = toDateString(d);
    working.set(ds, byDate.has(ds) ? byDate.get(ds)! : isWeekdayWorking(d));
  }
  const workingDays = [...working.values()].filter(Boolean).length;

  const records = await prisma.studentAttendance.findMany({
    where: { enrollmentId, date: { gte: fromDate, lte: toDate } },
  });
  const counts = { present: 0, absent: 0, late: 0, leave: 0 };
  let presentOnWorking = 0;
  let lateOnWorking = 0;
  for (const record of records) {
    counts[record.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
    if (working.get(toDateString(record.date))) {
      if (record.status === 'PRESENT') presentOnWorking += 1;
      if (record.status === 'LATE') lateOnWorking += 1;
    }
  }
  return {
    workingDays,
    ...counts,
    percent: workingDays > 0 ? attendancePercentage(presentOnWorking, lateOnWorking, workingDays) : null,
  };
}
