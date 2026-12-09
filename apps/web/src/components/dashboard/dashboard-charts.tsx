'use client';

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatMoney,
  type AttendanceTrendDay,
  type DashboardResultsDistribution,
  type IncomeVsExpensesChart,
} from '@sms/shared';

/**
 * Dashboard charts (Module 11) — Recharts. Colours use the shadcn CSS
 * variables where the colour must follow the theme (`hsl(var(--…))`) and
 * fixed hues for the semantic income/expense/grade colours, which read in
 * both light and dark mode.
 */

const GRID_STROKE = 'hsl(var(--border))';
const TICK_FILL = 'hsl(var(--muted-foreground))';
const INCOME_FILL = '#16a34a';
const EXPENSES_FILL = '#dc2626';
const NET_STROKE = 'hsl(var(--primary))';
const TREND_FILL = '#0E7C7B';

const GRADE_FILL: Record<string, string> = {
  'A+': '#16a34a',
  A: '#4d7c0f',
  B: '#a16207',
  C: '#c2410c',
  D: '#dc2626',
  F: '#991b1b',
};

type TooltipEntry = { name?: string; value?: number | string; color?: string; payload?: Record<string, unknown> };

function ChartTooltip({
  active,
  payload,
  label,
  formatter,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string;
  formatter: (entry: TooltipEntry) => string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md border bg-background px-3 py-2 text-sm shadow-md">
      {label ? <p className="mb-1 font-medium">{label}</p> : null}
      {payload.map((entry, i) => (
        <p key={i} className="flex items-center gap-2 text-muted-foreground">
          <span
            className="inline-block size-2.5 rounded-sm"
            style={{ backgroundColor: entry.color ?? NET_STROKE }}
          />
          {entry.name}: <span className="font-medium text-foreground">{formatter(entry)}</span>
        </p>
      ))}
    </div>
  );
}

function shortDate(dateStr: string): string {
  const [, month, day] = dateStr.split('-');
  return `${day}/${month}`;
}

/** Income vs expenses: bars per month + a net line (architecture §14). */
export function IncomeVsExpensesChartCard({
  data,
  currency,
}: {
  data: IncomeVsExpensesChart;
  currency: string;
}) {
  const rows = data.months.map((m) => ({
    ...m,
    netMinor: m.incomeMinor - m.expensesMinor,
  }));
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: TICK_FILL, fontSize: 12 }} tickLine={false} axisLine={false} />
          <YAxis
            tick={{ fill: TICK_FILL, fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => formatMoney(v, currency)}
            width={90}
          />
          <Tooltip
            content={
              <ChartTooltip
                formatter={(e) =>
                  typeof e.value === 'number' ? formatMoney(e.value, currency) : String(e.value ?? '')
                }
              />
            }
          />
          <Legend />
          <Bar dataKey="incomeMinor" name="Income" fill={INCOME_FILL} radius={[4, 4, 0, 0]} />
          <Bar dataKey="expensesMinor" name="Expenses" fill={EXPENSES_FILL} radius={[4, 4, 0, 0]} />
          {/* Phase 6 — the Net line is straight segments between the actual
              monthly points (never a smoothed curve), with a dot on every
              month and a zero reference line. The old `monotone` curve
              implied values between months that do not exist, so a genuine
              negative October (Rs 1,000 of expenses, no collections yet)
              read as a mysterious dip "around Sep–Oct" instead of a point
              anchored at October, directly above its expense bar. */}
          <ReferenceLine y={0} stroke={NET_STROKE} strokeOpacity={0.5} />
          <Line
            type="linear"
            dataKey="netMinor"
            name="Net"
            stroke={NET_STROKE}
            strokeWidth={2}
            dot={{ r: 3, fill: NET_STROKE, strokeWidth: 0 }}
            activeDot={{ r: 4 }}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Attendance trend: attendance % per working day as an area (architecture §14). */
export function AttendanceTrendChart({ data }: { data: AttendanceTrendDay[] }) {
  const rows = data.map((d) => ({ ...d, label: shortDate(d.date) }));
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: TICK_FILL, fontSize: 12 }} tickLine={false} axisLine={false} />
          <YAxis
            domain={[0, 100]}
            tick={{ fill: TICK_FILL, fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => `${v}%`}
            width={48}
          />
          <Tooltip
            content={
              <ChartTooltip
                formatter={(e) => {
                  if (e.name === 'Attendance') return `${e.value}%`;
                  return String(e.value ?? '');
                }}
              />
            }
          />
          <Area
            type="monotone"
            dataKey="percentage"
            name="Attendance"
            stroke={TREND_FILL}
            fill={TREND_FILL}
            fillOpacity={0.25}
            strokeWidth={2}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Results distribution: students per grade band for the latest published exam. */
export function ResultsDistributionChart({ data }: { data: DashboardResultsDistribution }) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data.bands} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
          <CartesianGrid stroke={GRID_STROKE} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="grade" tick={{ fill: TICK_FILL, fontSize: 12 }} tickLine={false} axisLine={false} />
          <YAxis
            allowDecimals={false}
            tick={{ fill: TICK_FILL, fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <Tooltip
            content={
              <ChartTooltip
                formatter={(e) => `${e.value} student${e.value === 1 ? '' : 's'}`}
              />
            }
          />
          <Bar dataKey="count" name="Students" radius={[4, 4, 0, 0]}>
            {data.bands.map((band) => (
              <Cell key={band.grade} fill={GRADE_FILL[band.grade] ?? NET_STROKE} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
