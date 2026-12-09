import {
  averagePercent,
  buildIncomeExpenseSeries,
  distributionBands,
  isWeekdayWorking,
  passFailCounts,
  trendPercentage,
  workingDayMap,
} from './dashboard.math';

describe('dashboard.math', () => {
  describe('buildIncomeExpenseSeries', () => {
    it('zero-fills all 12 months and groups payments/expenses by month', () => {
      const series = buildIncomeExpenseSeries(
        2026,
        [
          { paidAt: new Date('2026-12-05T10:00:00.000Z'), amountMinor: 10000 },
          { paidAt: new Date('2026-12-20T10:00:00.000Z'), amountMinor: 5000 },
          { paidAt: new Date('2026-11-02T10:00:00.000Z'), amountMinor: 7000 },
        ],
        [
          { expenseDate: new Date('2026-12-03T00:00:00.000Z'), amountMinor: 3000 },
          { expenseDate: new Date('2026-10-15T00:00:00.000Z'), amountMinor: 9000 },
        ],
      );
      expect(series.months).toHaveLength(12);
      expect(series.months[11]).toEqual({
        month: '2026-12',
        label: 'Dec',
        incomeMinor: 15000,
        expensesMinor: 3000,
      });
      expect(series.months[10]).toEqual({
        month: '2026-11',
        label: 'Nov',
        incomeMinor: 7000,
        expensesMinor: 0,
      });
      expect(series.months[9]).toEqual({
        month: '2026-10',
        label: 'Oct',
        incomeMinor: 0,
        expensesMinor: 9000,
      });
      expect(series.months[0]).toEqual({
        month: '2026-01',
        label: 'Jan',
        incomeMinor: 0,
        expensesMinor: 0,
      });
      expect(series.totalIncomeMinor).toBe(22000);
      expect(series.totalExpensesMinor).toBe(12000);
    });

    it('ignores payments and expenses outside the requested year', () => {
      const series = buildIncomeExpenseSeries(
        2026,
        [{ paidAt: new Date('2027-01-01T00:00:00.000Z'), amountMinor: 1000 }],
        [{ expenseDate: new Date('2025-12-31T00:00:00.000Z'), amountMinor: 2000 }],
      );
      expect(series.totalIncomeMinor).toBe(0);
      expect(series.totalExpensesMinor).toBe(0);
      expect(series.months.every((m) => m.incomeMinor === 0 && m.expensesMinor === 0)).toBe(true);
    });
  });

  describe('trendPercentage', () => {
    it('counts present + late over total, one decimal', () => {
      expect(trendPercentage(8, 1, 10)).toBe(90);
      expect(trendPercentage(1, 0, 3)).toBe(33.3);
    });

    it('is 0 when there are no enrolled students, not NaN', () => {
      expect(trendPercentage(0, 0, 0)).toBe(0);
    });
  });

  describe('isWeekdayWorking', () => {
    it('treats Sunday as the only weekly holiday (Mon–Sat are working days)', () => {
      // 2026-12-05 is a Saturday, 2026-12-06 a Sunday, 2026-12-07 a Monday.
      expect(isWeekdayWorking(new Date('2026-12-05T00:00:00.000Z'))).toBe(true); // Saturday
      expect(isWeekdayWorking(new Date('2026-12-06T00:00:00.000Z'))).toBe(false); // Sunday
      expect(isWeekdayWorking(new Date('2026-12-07T00:00:00.000Z'))).toBe(true); // Monday
    });
  });

  describe('workingDayMap', () => {
    it('lets SchoolDay rows win and falls back to Mon–Sat', () => {
      // 2026-12-05 is a Saturday, 2026-12-07 a Monday, 2026-12-08 a Tuesday.
      const map = workingDayMap(
        [{ date: new Date('2026-12-05T00:00:00.000Z'), isWorkingDay: true }],
        '2026-12-05',
        '2026-12-08',
      );
      expect(map.get('2026-12-05')).toBe(true); // row says working (Saturday school day)
      expect(map.get('2026-12-06')).toBe(false); // Sunday, no row
      expect(map.get('2026-12-07')).toBe(true); // Monday
      expect(map.get('2026-12-08')).toBe(true); // Tuesday
    });

    it('falls back to working on a Saturday with no SchoolDay row', () => {
      const map = workingDayMap([], '2026-12-05', '2026-12-06');
      expect(map.get('2026-12-05')).toBe(true); // Saturday
      expect(map.get('2026-12-06')).toBe(false); // Sunday
    });

    it('a non-working SchoolDay row overrides a weekday', () => {
      const map = workingDayMap(
        [{ date: new Date('2026-12-07T00:00:00.000Z'), isWorkingDay: false }],
        '2026-12-07',
        '2026-12-07',
      );
      expect(map.get('2026-12-07')).toBe(false);
    });
  });

  describe('distributionBands', () => {
    it('orders bands by the grading scale and counts per grade', () => {
      const bands = distributionBands(
        [
          { grade: 'A+' },
          { grade: 'A+' },
          { grade: 'B' },
          { grade: 'F' },
          { grade: 'A' },
        ],
        ['A+', 'A', 'B', 'C', 'D', 'F'],
      );
      expect(bands).toEqual([
        { grade: 'A+', count: 2 },
        { grade: 'A', count: 1 },
        { grade: 'B', count: 1 },
        { grade: 'F', count: 1 },
      ]);
    });

    it('lists grades outside the scale after the known bands', () => {
      const bands = distributionBands([{ grade: 'X' }, { grade: 'A' }], ['A', 'B']);
      expect(bands).toEqual([
        { grade: 'A', count: 1 },
        { grade: 'X', count: 1 },
      ]);
    });
  });

  describe('passFailCounts / averagePercent', () => {
    it('splits at the 40% pass mark', () => {
      expect(passFailCounts([{ percent: 91 }, { percent: 40 }, { percent: 39.9 }])).toEqual({
        passCount: 2,
        failCount: 1,
      });
    });

    it('averages to 2 decimals and is null with no results', () => {
      expect(averagePercent([{ percent: 90 }, { percent: 80 }, { percent: 70 }])).toBe(80);
      expect(averagePercent([{ percent: 91.83 }, { percent: 38.83 }])).toBe(65.33);
      expect(averagePercent([])).toBeNull();
    });
  });
});
