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
  Pie,
  PieChart,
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

/**
 * Phase 10 — generic donut (fee collection status, attendance split).
 * Slices are fixed hues that read in light and dark mode; the centre
 * carries the headline figure and the legend lists every slice with its
 * formatted value. Zero-total data renders an honest empty state.
 */
export function DonutChart({
  slices,
  centerValue,
  centerLabel,
  formatValue,
}: {
  slices: { name: string; value: number; fill: string }[];
  centerValue: string;
  centerLabel: string;
  formatValue: (value: number) => string;
}) {
  const total = slices.reduce((sum, s) => sum + s.value, 0);
  if (total <= 0) {
    return (
      <p className="flex h-56 items-center justify-center text-sm text-muted-foreground">
        No data yet.
      </p>
    );
  }
  return (
    <div>
      <div className="relative mx-auto h-52 w-full max-w-[260px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={slices}
              dataKey="value"
              nameKey="name"
              innerRadius="64%"
              outerRadius="90%"
              paddingAngle={2}
              strokeWidth={0}
            >
              {slices.map((s) => (
                <Cell key={s.name} fill={s.fill} />
              ))}
            </Pie>
            <Tooltip
              content={
                <ChartTooltip formatter={(e) => formatValue(Number(e.value ?? 0))} />
              }
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-extrabold tracking-tight">{centerValue}</span>
          <span className="max-w-[120px] text-center text-xs text-muted-foreground">{centerLabel}</span>
        </div>
      </div>
      <ul className="mt-2 space-y-1.5">
        {slices.map((s) => (
          <li key={s.name} className="flex items-center gap-2 text-sm">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: s.fill }} />
            <span className="text-muted-foreground">{s.name}</span>
            <span className="ml-auto font-medium">{formatValue(s.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Phase 10 — tiny bar sparkline for the wide banner cards (monthly
 * income). Pure SVG, no chart library needed at this size.
 */
export function MiniBars({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(...values, 1);
  return (
    <svg viewBox="0 0 120 40" className={className} aria-hidden="true">
      {values.map((v, i) => {
        const h = Math.max(2, (v / max) * 36);
        return (
          <rect
            key={i}
            x={i * 10 + 1}
            y={40 - h}
            width={7}
            height={h}
            rx={2}
            fill="currentColor"
            opacity={0.45 + (0.45 * v) / max}
          />
        );
      })}
    </svg>
  );
}
