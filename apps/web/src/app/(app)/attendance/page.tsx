'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react';
import {
  ATTENDANCE_STATUSES,
  ATTENDANCE_STATUS_LABELS,
  type AttendanceStatus,
  type ClassAttendance,
  type PublicClass,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/ui/page-header';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

/** Today's date as YYYY-MM-DD in the browser's local timezone. */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const STATUS_STYLES: Record<AttendanceStatus, string> = {
  PRESENT: 'bg-emerald-600 text-white hover:bg-emerald-700',
  ABSENT: 'bg-red-600 text-white hover:bg-red-700',
  LATE: 'bg-amber-500 text-white hover:bg-amber-600',
  LEAVE: 'bg-sky-600 text-white hover:bg-sky-700',
};

export default function AttendancePage() {
  const { user } = useAuth();
  const [classes, setClasses] = useState<PublicClass[]>([]);
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [date, setDate] = useState(localToday());
  const [attendance, setAttendance] = useState<ClassAttendance | null>(null);
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus | null>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const selectedClass = classes.find((c) => c.id === classId);
  const sections = selectedClass?.sections ?? [];
  const isTeacher = user?.role === 'TEACHER';
  const today = localToday();

  const loadClasses = useCallback(async () => {
    try {
      setClasses(await api.listClasses());
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load classes.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadClasses();
  }, [loadClasses]);

  const loadRoster = useCallback(async () => {
    if (!classId || !sectionId || !date) {
      setAttendance(null);
      return;
    }
    setLoading(true);
    setNotice(null);
    try {
      const result = await api.getClassAttendance({ classId, sectionId, date });
      setAttendance(result);
      const nextStatuses: Record<string, AttendanceStatus | null> = {};
      const nextNotes: Record<string, string> = {};
      for (const row of result.roster) {
        nextStatuses[row.studentId] = row.status;
        nextNotes[row.studentId] = row.note ?? '';
      }
      setStatuses(nextStatuses);
      setNotes(nextNotes);
      setReason('');
    } catch (err) {
      setAttendance(null);
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load the roster.',
      });
    } finally {
      setLoading(false);
    }
  }, [classId, sectionId, date]);

  useEffect(() => {
    void loadRoster();
  }, [loadRoster]);

  const roster = attendance?.roster ?? [];
  /** Rows whose existing record would change — those need a reason (architecture §7). */
  const needsReason = roster.some((row) => {
    if (!row.recordId) return false;
    const chosen = statuses[row.studentId];
    return (
      (chosen !== null && chosen !== undefined && chosen !== row.status) ||
      (notes[row.studentId] ?? '') !== (row.note ?? '')
    );
  });
  const markedCount = roster.filter((row) => statuses[row.studentId]).length;

  function markAllPresent() {
    const next: Record<string, AttendanceStatus | null> = {};
    for (const row of roster) next[row.studentId] = 'PRESENT';
    setStatuses(next);
  }

  async function handleSave() {
    if (!attendance) return;
    const entries = roster
      .filter((row) => statuses[row.studentId])
      .map((row) => ({
        studentId: row.studentId,
        status: statuses[row.studentId]!,
        note: (notes[row.studentId] ?? '').trim() || undefined,
      }));
    if (entries.length === 0) {
      setNotice({ kind: 'error', message: 'Choose a status for at least one student before saving.' });
      return;
    }
    if (needsReason && reason.trim() === '') {
      setNotice({
        kind: 'error',
        message: 'You changed an existing record — a reason is required for corrections.',
      });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const result = await api.markAttendance({
        classId,
        sectionId,
        date,
        reason: reason.trim() || undefined,
        entries,
      });
      setNotice({
        kind: 'success',
        message: `Saved: ${result.created} new, ${result.updated} updated, ${result.unchanged} unchanged.`,
      });
      await loadRoster();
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
      <PageHeader
        title="Attendance"
        description="Mark daily attendance for a class. Re-marking a date updates the record (with a reason)."
        actions={
          <Link href="/attendance/reports">
            <Button variant="outline">Monthly reports</Button>
          </Link>
        }
      />

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'success'}>
          {notice.kind === 'error' ? <AlertTriangle className="size-4" /> : <CheckCircle2 className="size-4" />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Mark attendance</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="class">Class</Label>
              <select
                id="class"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={classId}
                onChange={(e) => {
                  setClassId(e.target.value);
                  setSectionId('');
                }}
              >
                <option value="">Select a class</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="section">Section</Label>
              <select
                id="section"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                disabled={!selectedClass}
              >
                <option value="">Select a section</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="date">Date</Label>
              <Input
                id="date"
                type="date"
                value={date}
                max={today}
                onChange={(e) => setDate(e.target.value)}
              />
              {isTeacher && date !== today && (
                <p className="text-xs text-amber-600">
                  Teachers can only mark today&apos;s attendance; past dates need an Admin.
                </p>
              )}
            </div>
          </div>

          {attendance && attendance.holiday && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertDescription>
                {date} is {attendance.holiday.name} — a holiday. Attendance cannot be marked on a
                holiday, and the day does not count towards attendance percentages.
              </AlertDescription>
            </Alert>
          )}

          {attendance && !attendance.isWorkingDay && !attendance.holiday && (
            <Alert>
              <AlertTriangle className="size-4" />
              <AlertDescription>
                {date} is not a working day
                {attendance.workingDayNote ? ` (${attendance.workingDayNote})` : ' (weekend or holiday)'}.
                Marking is allowed, but the day does not count towards attendance percentages.
              </AlertDescription>
            </Alert>
          )}

          {loading && (
            <div className="flex items-center justify-center py-8" role="status">
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading roster" />
            </div>
          )}

          {!loading && attendance && roster.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No students are enrolled in this class/section yet.
            </p>
          )}

          {!loading && roster.length > 0 && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                  {markedCount} of {roster.length} marked · unmarked students stay unmarked
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={markAllPresent}
                  disabled={Boolean(attendance?.holiday)}
                >
                  Mark all present
                </Button>
              </div>

              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left">
                      <th className="px-4 py-2 font-medium">Roll</th>
                      <th className="px-4 py-2 font-medium">Student</th>
                      <th className="px-4 py-2 font-medium">Status</th>
                      <th className="px-4 py-2 font-medium">Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roster.map((row) => (
                      <tr key={row.studentId} className="border-b last:border-0">
                        <td className="px-4 py-2 text-muted-foreground">{row.rollNo ?? '—'}</td>
                        <td className="px-4 py-2">
                          <span className="font-medium">
                            {row.firstName} {row.lastName}
                          </span>
                          <span className="block text-xs text-muted-foreground">{row.admissionNo}</span>
                          {row.recordId && row.markedByName && (
                            <span className="block text-xs text-muted-foreground">
                              Marked by {row.markedByName}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex flex-wrap gap-1" role="group" aria-label={`Attendance for ${row.firstName} ${row.lastName}`}>
                            {ATTENDANCE_STATUSES.map((status) => {
                              const selected = statuses[row.studentId] === status;
                              return (
                                <button
                                  key={status}
                                  type="button"
                                  aria-pressed={selected}
                                  title={ATTENDANCE_STATUS_LABELS[status]}
                                  onClick={() =>
                                    setStatuses((prev) => ({ ...prev, [row.studentId]: status }))
                                  }
                                  className={cn(
                                    'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                                    selected
                                      ? STATUS_STYLES[status]
                                      : 'border-input bg-background text-muted-foreground hover:bg-muted',
                                  )}
                                >
                                  {ATTENDANCE_STATUS_LABELS[status]}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          <Input
                            value={notes[row.studentId] ?? ''}
                            onChange={(e) =>
                              setNotes((prev) => ({ ...prev, [row.studentId]: e.target.value }))
                            }
                            placeholder="Optional note"
                            maxLength={500}
                            aria-label={`Note for ${row.firstName} ${row.lastName}`}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {needsReason && (
                <div className="space-y-2">
                  <Label htmlFor="reason">Reason for the correction (required)</Label>
                  <Input
                    id="reason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. First marking was entered against the wrong roster"
                    maxLength={500}
                  />
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  onClick={() => void handleSave()}
                  disabled={saving || markedCount === 0 || Boolean(attendance?.holiday)}
                >
                  {saving && <Loader2 className="size-4 animate-spin" />}
                  Save attendance
                </Button>
              </div>
            </>
          )}

          {!loading && !attendance && classId && sectionId && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              Could not load the roster for this class and date.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
