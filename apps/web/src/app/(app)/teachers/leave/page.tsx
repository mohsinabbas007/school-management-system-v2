'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import {
  LEAVE_STATUSES,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPES,
  LEAVE_TYPE_LABELS,
  type LeaveStatus,
  type LeaveType,
  type PublicLeaveRequest,
} from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { leaveStatusClasses } from '@/lib/teachers';
import { cn } from '@/lib/utils';

type Notice = { kind: 'success' | 'error'; message: string } | null;

export default function LeavePage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';
  const isTeacher = user?.role === 'TEACHER';

  const [requests, setRequests] = useState<PublicLeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);
  const [statusFilter, setStatusFilter] = useState<LeaveStatus | ''>('PENDING');

  const [teacherId, setTeacherId] = useState('');
  const [type, setType] = useState<LeaveType>('CASUAL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reason, setReason] = useState('');
  const [creating, setCreating] = useState(false);

  const [decisionNote, setDecisionNote] = useState('');
  const [deciding, setDeciding] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.listLeaves({
        status: statusFilter || undefined,
        staffProfileId: teacherId || undefined,
        pageSize: 50,
      });
      setRequests(result.data);
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not load leave requests.',
      });
    } finally {
      setLoading(false);
    }
  }, [statusFilter, teacherId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setNotice(null);
    try {
      await api.createLeave({
        staffProfileId: isAdmin ? teacherId || undefined : undefined,
        type,
        fromDate,
        toDate,
        reason: reason.trim(),
      });
      setNotice({ kind: 'success', message: 'Leave request submitted.' });
      setReason('');
      setFromDate('');
      setToDate('');
      await load();
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not submit the request.',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleDecide(leaveId: string, approve: boolean) {
    setDeciding(leaveId);
    setNotice(null);
    try {
      const payload = { decisionNote: decisionNote.trim() || undefined };
      const updated = approve
        ? await api.approveLeave(leaveId, payload)
        : await api.rejectLeave(leaveId, payload);
      setRequests((rows) => rows.map((r) => (r.id === leaveId ? updated : r)));
      setDecisionNote('');
      setNotice({
        kind: 'success',
        message: approve
          ? `Approved — ${updated.workingDays} working day(s) marked as leave.`
          : 'Rejected.',
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not decide the request.',
      });
    } finally {
      setDeciding(null);
    }
  }

  async function handleCancel(leaveId: string) {
    setNotice(null);
    try {
      const updated = await api.cancelLeave(leaveId);
      setRequests((rows) => rows.map((r) => (r.id === leaveId ? updated : r)));
      setNotice({ kind: 'success', message: 'Request cancelled.' });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not cancel the request.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Leave requests</h1>
        <p className="text-sm text-muted-foreground">
          {isTeacher
            ? 'Your leave requests. Approved leave automatically marks those days as Leave in staff attendance.'
            : 'Approval queue. There is no leave-balance tracking yet — requests are approved or rejected on their own merits.'}
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle>New request</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {isAdmin && (
              <div className="space-y-1.5">
                <Label htmlFor="teacherId">Teacher id (blank = yourself)</Label>
                <Input
                  id="teacherId"
                  value={teacherId}
                  onChange={(e) => setTeacherId(e.target.value)}
                  placeholder="Teacher profile id"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="type">Type</Label>
              <select
                id="type"
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                value={type}
                onChange={(e) => setType(e.target.value as LeaveType)}
              >
                {LEAVE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {LEAVE_TYPE_LABELS[t]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fromDate">From *</Label>
              <Input id="fromDate" type="date" required value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="toDate">To *</Label>
              <Input id="toDate" type="date" required value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="reason">Reason *</Label>
              <Input id="reason" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" />
            </div>
            <div className="flex items-end sm:col-span-2 lg:col-span-1">
              <Button type="submit" disabled={creating}>
                {creating && <Loader2 className="mr-2 size-4 animate-spin" />}
                Submit request
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Requests</CardTitle>
          <CardDescription>
            {requests.length} request{requests.length === 1 ? '' : 's'} shown.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Label htmlFor="status">Status</Label>
            <select
              id="status"
              className="flex h-9 rounded-md border border-input bg-background px-3 text-sm"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as LeaveStatus | '')}
            >
              <option value="">All</option>
              {LEAVE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {LEAVE_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading requests…
            </p>
          ) : requests.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No requests.</p>
          ) : (
            <div className="space-y-3">
              {requests.map((r) => (
                <div key={r.id} className="rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium">
                      <Link href={`/teachers/${r.staffProfileId}`} className="text-primary hover:underline">
                        {r.firstName} {r.lastName}
                      </Link>{' '}
                      <span className="text-muted-foreground">
                        · {LEAVE_TYPE_LABELS[r.type]} · {r.fromDate} → {r.toDate} ({r.workingDays} working day
                        {r.workingDays === 1 ? '' : 's'})
                      </span>
                    </p>
                    <span
                      className={cn(
                        'inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                        leaveStatusClasses(r.status),
                      )}
                    >
                      {LEAVE_STATUS_LABELS[r.status]}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">{r.reason}</p>
                  {r.decisionNote && (
                    <p className="mt-1 text-muted-foreground">Decision: {r.decisionNote}</p>
                  )}
                  {r.status === 'PENDING' && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Input
                        aria-label="Decision note"
                        placeholder="Decision note (optional)"
                        className="max-w-xs"
                        value={decisionNote}
                        onChange={(e) => setDecisionNote(e.target.value)}
                      />
                      {isAdmin && (
                        <>
                          <Button
                            size="sm"
                            disabled={deciding === r.id}
                            onClick={() => handleDecide(r.id, true)}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={deciding === r.id}
                            onClick={() => handleDecide(r.id, false)}
                          >
                            Reject
                          </Button>
                        </>
                      )}
                      {(isTeacher || isAdmin) && (
                        <Button size="sm" variant="ghost" onClick={() => handleCancel(r.id)}>
                          Cancel request
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
