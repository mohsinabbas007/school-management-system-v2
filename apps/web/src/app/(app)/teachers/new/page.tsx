'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Loader2, Plus, Trash2 } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, ApiClientError } from '@/lib/api-client';

type Notice = { kind: 'success' | 'error'; message: string } | null;

interface QualificationRow {
  title: string;
  institution: string;
  year: string;
}

export default function NewTeacherPage() {
  const router = useRouter();
  const [loginMode, setLoginMode] = useState<'create' | 'link'>('create');
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [userId, setUserId] = useState('');
  const [employeeNo, setEmployeeNo] = useState('');
  const [designation, setDesignation] = useState('');
  const [dateOfJoining, setDateOfJoining] = useState('2026-08-01');
  const [bankDetails, setBankDetails] = useState('');
  const [qualifications, setQualifications] = useState<QualificationRow[]>([
    { title: '', institution: '', year: '' },
  ]);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);

  function setQualification(index: number, patch: Partial<QualificationRow>) {
    setQualifications((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    setTemporaryPassword(null);
    try {
      const quals = qualifications
        .filter((q) => q.title.trim())
        .map((q) => ({
          title: q.title.trim(),
          institution: q.institution.trim() || undefined,
          year: q.year ? Number(q.year) : undefined,
        }));
      const result = await api.createTeacher({
        ...(loginMode === 'create'
          ? {
              createLogin: {
                email: email.trim(),
                firstName: firstName.trim(),
                lastName: lastName.trim(),
                phone: phone.trim() || undefined,
                password: password || undefined,
              },
            }
          : { userId: userId.trim() }),
        employeeNo: employeeNo.trim() || undefined,
        designation: designation.trim(),
        qualifications: quals,
        dateOfJoining,
        bankDetails: bankDetails.trim() || undefined,
      });
      setCreatedId(result.teacher.id);
      if (result.temporaryPassword) setTemporaryPassword(result.temporaryPassword);
      setNotice({
        kind: 'success',
        message: `Teacher ${result.teacher.firstName} ${result.teacher.lastName} created (${result.teacher.employeeNo}).`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        message: err instanceof ApiClientError ? err.message : 'Could not create the teacher.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Add teacher</h1>
        <p className="text-sm text-muted-foreground">
          Create the profile and either create the login or link an existing Teacher account.
        </p>
      </div>

      {notice && (
        <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      {temporaryPassword && (
        <Alert>
          <CheckCircle2 className="size-4" />
          <AlertDescription>
            One-time temporary password (shown only once — share it with the teacher, they will be
            asked to change it on first login):{' '}
            <code className="font-mono font-semibold">{temporaryPassword}</code>
          </AlertDescription>
        </Alert>
      )}

      {createdId && (
        <div className="flex gap-2">
          <Button asChild>
            <Link href={`/teachers/${createdId}`}>View profile</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link href="/teachers">Back to teachers</Link>
          </Button>
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <Card>
          <CardHeader>
            <CardTitle>Teacher profile</CardTitle>
            <CardDescription>
              The employee number is auto-generated (EMP-NNNN) when left blank.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-1.5">
              <Label>Login</Label>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant={loginMode === 'create' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setLoginMode('create')}
                >
                  Create login
                </Button>
                <Button
                  type="button"
                  variant={loginMode === 'link' ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setLoginMode('link')}
                >
                  Link existing user
                </Button>
              </div>
            </div>

            {loginMode === 'create' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email *</Label>
                  <Input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="phone">Phone</Label>
                  <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="firstName">First name *</Label>
                  <Input id="firstName" required value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="lastName">Last name *</Label>
                  <Input id="lastName" required value={lastName} onChange={(e) => setLastName(e.target.value)} />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="password">Password (optional — a temporary one is generated when blank)</Label>
                  <Input
                    id="password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Leave blank to auto-generate"
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="userId">Teacher user id *</Label>
                <Input
                  id="userId"
                  required
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  placeholder="UUID of an existing user with the Teacher role"
                />
                <p className="text-xs text-muted-foreground">
                  Find the user id in Users (Admin) — the user must already have the Teacher role.
                </p>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="designation">Designation *</Label>
                <Input
                  id="designation"
                  required
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="e.g. Senior Teacher"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="employeeNo">Employee no (optional)</Label>
                <Input
                  id="employeeNo"
                  value={employeeNo}
                  onChange={(e) => setEmployeeNo(e.target.value)}
                  placeholder="EMP-0001"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dateOfJoining">Date of joining *</Label>
                <Input
                  id="dateOfJoining"
                  type="date"
                  required
                  value={dateOfJoining}
                  onChange={(e) => setDateOfJoining(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bankDetails">Bank details</Label>
                <Input
                  id="bankDetails"
                  value={bankDetails}
                  onChange={(e) => setBankDetails(e.target.value)}
                  placeholder="Bank — account number"
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Qualifications</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setQualifications((rows) => [...rows, { title: '', institution: '', year: '' }])
                  }
                >
                  <Plus className="mr-1 size-4" /> Add
                </Button>
              </div>
              {qualifications.map((q, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[2fr_2fr_1fr_auto]">
                  <Input
                    aria-label="Qualification title"
                    placeholder="e.g. M.Sc Mathematics"
                    value={q.title}
                    onChange={(e) => setQualification(i, { title: e.target.value })}
                  />
                  <Input
                    aria-label="Institution"
                    placeholder="Institution"
                    value={q.institution}
                    onChange={(e) => setQualification(i, { institution: e.target.value })}
                  />
                  <Input
                    aria-label="Year"
                    placeholder="Year"
                    inputMode="numeric"
                    value={q.year}
                    onChange={(e) => setQualification(i, { year: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove qualification"
                    disabled={qualifications.length <= 1}
                    onClick={() => setQualifications((rows) => rows.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                </div>
              ))}
            </div>

            <div className="flex gap-2">
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 size-4 animate-spin" />}
                Create teacher
              </Button>
              <Button type="button" variant="outline" onClick={() => router.push('/teachers')}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}
