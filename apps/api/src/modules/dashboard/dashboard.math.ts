/**
 * Pure dashboard maths (Module 11) — no database or framework dependency,
 * so these functions are unit-tested directly.
 *
 * Rules (stated once, here):
 * - Income vs expenses is per CALENDAR month: income is POSTED fee payments
 *   received in the month; expenses are APPROVED + PAID expenses dated in
 *   the month. The 12-month series is always zero-filled, so a quiet month
 *   renders as 0 rather than disappearing from the chart.
 * - The attendance trend covers working days only. A SchoolDay row wins;
 *   dates without a row fall back to the Mon–Fri rule (Module 3 §7).
 * - Trend percentage = (present + late) / total, 0–100 with one decimal;
 *   a day with no enrolled students is 0, not NaN.
 * - The results distribution counts Result rows by grade band, ordered by
 *   the grading scale (highest band first); a grade outside the scale is
 *   listed after the known bands. Pass is the architecture default of 40%
 *   (Module 5: "pass at 40% overall").
 */

export const PASS_PERCENT = 40;

export const MONTH_SHORT_LABELS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** "YYYY-MM" for a UTC date. */
export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * 12-month income-vs-expenses series for a calendar year. Payments and
 * expenses outside the year are ignored; months with nothing are 0.
 */
export function buildIncomeExpenseSeries(
  year: number,
  payments: { paidAt: Date; amountMinor: number }[],
  expenses: { expenseDate: Date; amountMinor: number }[],
): {
  months: { month: string; label: string; incomeMinor: number; expensesMinor: number }[];
  totalIncomeMinor: number;
  totalExpensesMinor: number;
} {
  const months = Array.from({ length: 12 }, (_, i) => ({
    month: `${year}-${String(i + 1).padStart(2, '0')}`,
    label: MONTH_SHORT_LABELS[i] ?? '',
    incomeMinor: 0,
    expensesMinor: 0,
  }));
  let totalIncomeMinor = 0;
  let totalExpensesMinor = 0;
  for (const p of payments) {
    if (p.paidAt.getUTCFullYear() !== year) continue;
    const slot = months[p.paidAt.getUTCMonth()];
    if (!slot) continue;
    slot.incomeMinor += p.amountMinor;
    totalIncomeMinor += p.amountMinor;
  }
  for (const e of expenses) {
    if (e.expenseDate.getUTCFullYear() !== year) continue;
    const slot = months[e.expenseDate.getUTCMonth()];
    if (!slot) continue;
    slot.expensesMinor += e.amountMinor;
    totalExpensesMinor += e.amountMinor;
  }
  return { months, totalIncomeMinor, totalExpensesMinor };
}

/** Attendance percentage for one day: (present + late) / total, one decimal. */
export function trendPercentage(present: number, late: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round(((present + late) / total) * 1000) / 10;
}

/** A day is a working day when no SchoolDay row says otherwise and it is Mon–Sat. Sunday is the weekly holiday. */
export function isWeekdayWorking(date: Date): boolean {
  const day = date.getUTCDay();
  return day !== 0;
}

/** "YYYY-MM-DD" for a UTC date. */
export function toDateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Working-day flag per date in [from, to] (inclusive, "YYYY-MM-DD").
 * SchoolDay rows win; dates without a row fall back to Mon–Fri.
 */
export function workingDayMap(
  rows: { date: Date; isWorkingDay: boolean }[],
  from: string,
  to: string,
): Map<string, boolean> {
  const byDate = new Map(rows.map((r) => [toDateString(r.date), r.isWorkingDay]));
  const out = new Map<string, boolean>();
  const fromDate = new Date(`${from}T00:00:00.000Z`);
  const toDate = new Date(`${to}T00:00:00.000Z`);
  for (let d = new Date(fromDate); d <= toDate; d.setUTCDate(d.getUTCDate() + 1)) {
    const ds = toDateString(d);
    out.set(ds, byDate.has(ds) ? byDate.get(ds)! : isWeekdayWorking(d));
  }
  return out;
}

/**
 * Grade-band distribution for a set of results. Bands are the grading
 * scale's grades ordered highest-first; unknown grades trail afterwards.
 */
export function distributionBands(
  results: { grade: string }[],
  bands: string[],
): { grade: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of results) counts.set(r.grade, (counts.get(r.grade) ?? 0) + 1);
  const ordered = bands
    .filter((g) => counts.has(g))
    .map((g) => ({ grade: g, count: counts.get(g)! }));
  const unknown = [...counts.keys()]
    .filter((g) => !bands.includes(g))
    .sort()
    .map((g) => ({ grade: g, count: counts.get(g)! }));
  return [...ordered, ...unknown];
}

/** Pass/fail split at the architecture default pass mark. */
export function passFailCounts(
  results: { percent: number }[],
  passPercent: number = PASS_PERCENT,
): { passCount: number; failCount: number } {
  let passCount = 0;
  for (const r of results) if (r.percent >= passPercent) passCount += 1;
  return { passCount, failCount: results.length - passCount };
}

/** Average percent across results, 2 decimals, null when there are none. */
export function averagePercent(results: { percent: number }[]): number | null {
  if (results.length === 0) return null;
  return Number((results.reduce((a, r) => a + r.percent, 0) / results.length).toFixed(2));
}
