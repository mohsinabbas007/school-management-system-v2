'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  ATTENDANCE_STATUS_LABELS,
  type AttendanceStatus,
  type StaffAttendanceRoster,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';

type Notice = { kind: 'success' | 'error'; message: string } | null;

function todayString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

const STATUS_BUTTONS: AttendanceStatus[] = ['PRESENT', 'ABSENT', 'LATE', 'LEAVE'];

export default function StaffAttendancePage() {
  const { user } = useAuth();
  const isTeacher = user?.role === 'TEACHER';
  const [date, setDate] = useState(todayString());
  const [roster, setRoster] = useState<StaffAttendanceRoster | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus>>({});
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveResult, setSaveResult] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const result = await api.getStaffRoster(date);
      setRoster(result);
      const next: Record<string, AttendanceStatus> = {};
      for (const row of result.roster) {
        if (row.status) next[row.staffProfileId] = row.status;
      }
      setStatuses(next);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the roster.',
      });
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    void load();
  }, [load]);

  function markAllPresent() {
    if (!roster) return;
    const next: Record<string, AttendanceStatus> = {};
    for (const row of roster.roster) {
      if (!row.onApprovedLeave) next[row.staffProfileId] = 'PRESENT';
    }
    setStatuses(next);
  }

  async function handleSave() {
    if (!roster) return;
    setSaving(true);
    setNotice(null);
    setSaveResult(null);
    try {
      const entries = roster.roster
        .filter((row) => statuses[row.staffProfileId])
        .map((row) => ({ staffProfileId: row.staffProfileId, status: statuses[row.staffProfileId]! }));
      if (entries.length === 0) {
        setNotice({ kind: 'error', message: 'Mark at least one teacher first.' });
        return;
      }
      const result = await api.markStaffAttendance({
        date,
        entries,
        reason: reason.trim() || undefined,
      });
      setSaveResult(
        `Saved: ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged.`,
      );
      setReason('');
      await load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not save attendance.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Staff attendance</h1>
        <p className="text-sm text-muted-foreground">
          {isTeacher
            ? 'Mark your own attendance for today.'
            : 'Daily staff roster. Days covered by approved leave are locked to Leave.'}
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}
      {saveResult && (
        <Alert>
          <CheckCircle2 className="size-4" />
          <AlertDescription>{saveResult}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Mark attendance</CardTitle>
          <CardDescription>
            {roster && !roster.isWorkingDay && (
              <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400">
                <AlertTriangle className="size-4" /> This is not a working day
                {roster.workingDayNote ? ` (${roster.workingDayNote})` : ''} — marking is allowed but
                the day does not count towards percentages.
              </span>
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="date">Date</Label>
              <Input
                id="date"
                type="date"
                value={date}
                max={todayString()}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            {!isTeacher && (
              <Button variant="outline" onClick={markAllPresent}>
                Mark all present
              </Button>
            )}
            {isTeacher && (
              <p className="text-sm text-muted-foreground">
                Teachers can only mark their own attendance, and only for today.
              </p>
            )}
          </div>

          {loading ? (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading roster…
            </p>
          ) : !roster || roster.roster.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No teachers to mark.
            </p>
          ) : (
            <div className="space-y-2">
              {roster.roster.map((row) => {
                const selected = statuses[row.staffProfileId];
                return (
                  <div
                    key={row.staffProfileId}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                  >
                    <div>
                      <p className="font-medium">
                        {row.firstName} {row.lastName}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {row.employeeNo} · {row.designation}
                        </span>
                      </p>
                      {row.onApprovedLeave && (
                        <p className="text-xs text-amber-700 dark:text-amber-400">
                          Approved leave — locked to Leave
                        </p>
                      )}
                      {row.markedByName && (
                        <p className="text-xs text-muted-foreground">Marked by {row.markedByName}</p>
                      )}
                    </div>
                    <div className="flex gap-1.5" role="group" aria-label={`Attendance for ${row.firstName} ${row.lastName}`}>
                      {STATUS_BUTTONS.map((status) => (
                        <Button
                          key={status}
                          type="button"
                          size="sm"
                          variant={selected === status ? 'default' : 'outline'}
                          disabled={row.onApprovedLeave && status !== 'LEAVE'}
                          onClick={() =>
                            setStatuses((prev) => ({ ...prev, [row.staffProfileId]: status }))
                          }
                        >
                          {ATTENDANCE_STATUS_LABELS[status]}
                        </Button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="reason">
              Reason (required when changing an existing record)
            </Label>
            <Input
              id="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Corrected — was marked absent by mistake"
            />
          </div>

          <Button onClick={handleSave} disabled={saving || !roster || roster.roster.length === 0}>
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
            Save attendance
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Today</CardTitle>
        </CardHeader>
        <CardContent>
          <TodaySummary />
        </CardContent>
      </Card>
    </div>
  );
}

function TodaySummary() {
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof api.getStaffToday>> | null>(null);
  useEffect(() => {
    api.getStaffToday().then(setSummary).catch(() => undefined);
  }, []);
  if (!summary) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <p className="text-sm">
      {summary.date}: Present {summary.present} · Absent {summary.absent} · Late {summary.late} · Leave{' '}
      {summary.leave} · Unmarked {summary.unmarked} · Total {summary.total}
    </p>
  );
}
