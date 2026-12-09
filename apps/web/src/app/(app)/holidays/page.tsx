'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { HOLIDAY_TYPES, HOLIDAY_TYPE_LABELS } from '@sms/shared';
import type { HolidayType, PublicHoliday } from '@sms/shared';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;
type YearRow = { id: string; name: string; isCurrent: boolean; startDate: string; endDate: string };

const TYPE_BADGE: Record<HolidayType, string> = {
  PUBLIC: 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200',
  SCHOOL: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
  EXAM_BREAK: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
};

/** YYYY-MM-DD -> DD/MM/YYYY without any timezone shift. */
function displayDate(value: string): string {
  const [y, m, d] = value.split('-');
  return `${d}/${m}/${y}`;
}

function toKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function HolidaysPage() {
  const { user } = useAuth();
  const { confirm, dialog } = useConfirm();
  const { success, error: toastError } = useToast();
  const [years, setYears] = useState<YearRow[]>([]);
  const [yearId, setYearId] = useState('');
  const [holidays, setHolidays] = useState<PublicHoliday[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [monthCursor, setMonthCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PublicHoliday | null>(null);
  const [name, setName] = useState('');
  const [type, setType] = useState<HolidayType>('PUBLIC');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [saving, setSaving] = useState(false);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const year = years.find((y) => y.id === yearId);

  const load = useCallback(async (yId: string) => {
    setLoading(true);
    try {
      const list = await api.listHolidays({ academicYearId: yId });
      setHolidays(list);
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not load holidays.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api
      .listHolidayYears()
      .then((rows) => {
        setYears(rows);
        const current = rows.find((r) => r.isCurrent) ?? rows[0];
        if (current) setYearId(current.id);
      })
      .catch((err: unknown) => {
        setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not load academic years.' });
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (yearId) void load(yearId);
  }, [yearId, load]);

  const holidaysByDate = useMemo(() => {
    const map = new Map<string, PublicHoliday[]>();
    for (const h of holidays) {
      const start = new Date(`${h.startDate}T00:00:00`);
      const end = new Date(`${h.endDate}T00:00:00`);
      for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
        const key = toKey(d);
        const list = map.get(key) ?? [];
        list.push(h);
        map.set(key, list);
      }
    }
    return map;
  }, [holidays]);

  const calendarWeeks = useMemo(() => {
    const { year: y, month: m } = monthCursor;
    const first = new Date(y, m, 1);
    // Weeks start on Monday.
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(y, m, 1 - offset);
    const weeks: Date[][] = [];
    const cursor = new Date(start);
    for (let w = 0; w < 6; w += 1) {
      const week: Date[] = [];
      for (let d = 0; d < 7; d += 1) {
        week.push(new Date(cursor));
        cursor.setDate(cursor.getDate() + 1);
      }
      weeks.push(week);
      // Stop once the last week is entirely past the month.
      if (week.every((day) => day.getMonth() !== m)) break;
    }
    return weeks;
  }, [monthCursor]);

  const monthName = new Date(monthCursor.year, monthCursor.month, 1).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
  });

  function openAdd() {
    setEditing(null);
    setName('');
    setType('PUBLIC');
    setStartDate('');
    setEndDate('');
    setNotice(null);
    setFormOpen(true);
  }

  function openEdit(h: PublicHoliday) {
    setEditing(h);
    setName(h.name);
    setType(h.type);
    setStartDate(h.startDate);
    setEndDate(h.endDate);
    setNotice(null);
    setFormOpen(true);
  }

  async function handleSave() {
    if (!name.trim()) {
      setNotice({ kind: 'error', message: 'Enter a holiday name.' });
      return;
    }
    if (!startDate || !endDate) {
      setNotice({ kind: 'error', message: 'Pick a start and end date.' });
      return;
    }
    if (endDate < startDate) {
      setNotice({ kind: 'error', message: 'The end date must be on or after the start date.' });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      if (editing) {
        await api.updateHoliday(editing.id, { name: name.trim(), type, startDate, endDate });
        success('Holiday updated.');
      } else {
        await api.createHoliday({ name: name.trim(), type, startDate, endDate, academicYearId: yearId });
        success('Holiday added.');
      }
      setFormOpen(false);
      await load(yearId);
    } catch (err) {
      setNotice({ kind: 'error', message: err instanceof ApiClientError ? err.message : 'Could not save the holiday.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(h: PublicHoliday) {
    if (
      !(await confirm({
        title: `Delete ${h.name}?`,
        description: `${displayDate(h.startDate)} – ${displayDate(h.endDate)} will become working days again. Attendance can then be marked on them.`,
        confirmLabel: 'Delete holiday',
        variant: 'destructive',
      }))
    ) {
      return;
    }
    try {
      await api.deleteHoliday(h.id);
      success('Holiday deleted.');
      await load(yearId);
    } catch (err) {
      toastError(err instanceof ApiClientError ? err.message : 'Could not delete the holiday.');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Holidays"
        description="Public holidays, school breaks and exam breaks. Holiday dates are non-working days — attendance cannot be marked on them and they never count in attendance percentages."
        actions={
          canManage ? (
            <Button onClick={openAdd}>
              <Plus className="mr-2 h-4 w-4" /> Add holiday
            </Button>
          ) : undefined
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor="holiday-year">Academic year</Label>
        <select
          id="holiday-year"
          className="flex h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
          value={yearId}
          onChange={(e) => setYearId(e.target.value)}
        >
          {years.map((y) => (
            <option key={y.id} value={y.id}>
              {y.name}
              {y.isCurrent ? ' (current)' : ''}
            </option>
          ))}
        </select>
      </div>

      {formOpen && canManage && (
        <Card>
          <CardHeader>
            <CardTitle>{editing ? 'Edit holiday' : 'Add holiday'}</CardTitle>
            <CardDescription>
              The holiday&apos;s dates become non-working days in the school calendar{year ? ` for ${year.name}` : ''}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="holiday-name">Name</Label>
                <Input
                  id="holiday-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Eid-ul-Fitr"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="holiday-type">Type</Label>
                <select
                  id="holiday-type"
                  className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm"
                  value={type}
                  onChange={(e) => setType(e.target.value as HolidayType)}
                >
                  {HOLIDAY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {HOLIDAY_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="holiday-start">Start date</Label>
                <Input id="holiday-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="holiday-end">End date</Label>
                <Input id="holiday-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </div>
            </div>
            <div className="flex gap-2">
              <Button onClick={() => void handleSave()} disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editing ? 'Save changes' : 'Add holiday'}
              </Button>
              <Button variant="outline" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="flex items-center gap-2">
              <CalendarDays className="h-5 w-5 text-accent" />
              {monthName}
            </CardTitle>
            <div className="flex gap-1">
              <Button
                variant="outline"
                size="icon"
                aria-label="Previous month"
                onClick={() =>
                  setMonthCursor((c) => (c.month === 0 ? { year: c.year - 1, month: 11 } : { year: c.year, month: c.month - 1 }))
                }
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="icon"
                aria-label="Next month"
                onClick={() =>
                  setMonthCursor((c) => (c.month === 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: c.month + 1 }))
                }
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                <div key={d} className="py-1">
                  {d}
                </div>
              ))}
            </div>
            {calendarWeeks.map((week, wi) => (
              <div key={wi} className="grid grid-cols-7 gap-1">
                {week.map((day) => {
                  const key = toKey(day);
                  const dayHolidays = holidaysByDate.get(key) ?? [];
                  const inMonth = day.getMonth() === monthCursor.month;
                  const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                  const isHoliday = dayHolidays.length > 0;
                  return (
                    <div
                      key={key}
                      className={cn(
                        'min-h-16 rounded-md border p-1 text-left',
                        !inMonth && 'opacity-40',
                        isHoliday
                          ? 'border-teal-300 bg-teal-50 dark:border-teal-800 dark:bg-teal-950/50'
                          : isWeekend
                            ? 'bg-muted/50 text-muted-foreground'
                            : 'bg-card',
                      )}
                      title={isHoliday ? dayHolidays.map((h) => h.name).join(', ') : undefined}
                    >
                      <span className="text-sm font-medium">{day.getDate()}</span>
                      {isHoliday && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-tight text-teal-800 dark:text-teal-200">
                          {dayHolidays.map((h) => h.name).join(', ')}
                        </p>
                      )}
                      {isWeekend && !isHoliday && (
                        <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">Weekend</p>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            <p className="mt-3 text-xs text-muted-foreground">
              Teal days are holidays (non-working). Grey days are weekends. All other days are school working days.
            </p>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Holidays in {year?.name ?? 'this year'}</CardTitle>
            <CardDescription>{holidays.length} holiday{holidays.length === 1 ? '' : 's'} on the calendar.</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading holidays…
              </p>
            ) : holidays.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No holidays added yet{canManage ? ' — add the first one above.' : '.'}
              </p>
            ) : (
              <ul className="space-y-3">
                {holidays.map((h) => (
                  <li key={h.id} className="flex items-start justify-between gap-2 rounded-md border p-3">
                    <div>
                      <p className="font-medium">{h.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {displayDate(h.startDate)}
                        {h.endDate !== h.startDate ? ` – ${displayDate(h.endDate)}` : ''}
                      </p>
                      <span
                        className={cn(
                          'mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium',
                          TYPE_BADGE[h.type],
                        )}
                      >
                        {HOLIDAY_TYPE_LABELS[h.type]}
                      </span>
                    </div>
                    {canManage && (
                      <div className="flex shrink-0 gap-1">
                        <Button variant="ghost" size="icon" aria-label={`Edit ${h.name}`} onClick={() => openEdit(h)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${h.name}`}
                          onClick={() => void handleDelete(h)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {dialog}
    </div>
  );
}
