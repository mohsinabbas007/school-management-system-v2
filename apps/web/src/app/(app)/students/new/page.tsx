'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2 } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StudentForm } from '@/components/students/student-form';
import type { CreateStudentResult } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';

export default function NewStudentPage() {
  const { user } = useAuth();
  const [created, setCreated] = useState<CreateStudentResult | null>(null);

  const canManage = user?.role === 'SUPER_ADMIN' || user?.role === 'ADMIN';

  if (!canManage) {
    return (
      <Alert variant="destructive">
        <AlertDescription>Only Super Admin and Principal / Admin admit students.</AlertDescription>
      </Alert>
    );
  }

  if (created) {
    const logins = created.guardianLogins.filter((g) => g.temporaryPassword);
    return (
      <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-accent" />
              {created.firstName} {created.lastName} admitted
            </CardTitle>
            <CardDescription>
              Admission number <span className="font-semibold text-foreground">{created.admissionNo}</span>
              {created.currentEnrollment &&
                ` · ${created.currentEnrollment.className} ${created.currentEnrollment.sectionName}, roll no ${created.currentEnrollment.rollNo}`}
              {created.capacityWarning && ' · the section is at capacity.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {logins.length > 0 && (
              <Alert>
                <AlertTitle>Parent logins — shown once, copy them now</AlertTitle>
                <AlertDescription>
                  <ul className="mt-2 space-y-1">
                    {logins.map((g) => (
                      <li key={g.guardianId}>
                        {g.email}: <code className="font-semibold">{g.temporaryPassword}</code> (must be
                        changed on first login)
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
            {created.guardianLogins.some((g) => g.loginReused) && (
              <p className="text-sm text-muted-foreground">
                One guardian was linked to an existing parent login — no new password was created for
                them.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Link href={`/students/${created.id}`}>
                <Button>View profile</Button>
              </Link>
              <Link href="/students">
                <Button variant="outline">Back to students</Button>
              </Link>
              <Button variant="outline" onClick={() => setCreated(null)}>
                Admit another student
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Admit student</h2>
        <p className="text-muted-foreground">
          Create the student record, enrol them in a class, and add guardians.
        </p>
      </div>
      <StudentForm onDone={setCreated} onCancel={() => window.history.back()} />
    </div>
  );
}
