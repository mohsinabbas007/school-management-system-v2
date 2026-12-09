'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, MessageCircle } from 'lucide-react';
import { admissionWhatsAppMessage, buildWaLink } from '@sms/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { StudentForm } from '@/components/students/student-form';
import type { CreateStudentResult } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';
import { useSettings } from '@/lib/settings-context';

export default function NewStudentPage() {
  const { user } = useAuth();
  const { settings } = useSettings();
  const [created, setCreated] = useState<CreateStudentResult | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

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
    const father = created.guardians.find((g) => g.relationship === 'FATHER') ??
      created.guardians.find((g) => g.isPrimary) ?? created.guardians[0];
    const fatherNumber = father?.whatsapp?.trim() || father?.phone?.trim() || null;
    const currency = settings?.currency ?? 'PKR';
    const whatsappLink = buildWaLink(
      fatherNumber,
      admissionWhatsAppMessage({
        schoolName: settings?.schoolName ?? 'Qaid E Azam Model School',
        studentName: `${created.firstName} ${created.lastName}`,
        admissionNo: created.admissionNo,
        className: created.currentEnrollment?.className ?? '',
        sectionName: created.currentEnrollment?.sectionName ?? '',
        monthlyFeeMinor: 0,
        currency,
      }),
    );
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
            {warnings.length > 0 && (
              <Alert>
                <AlertTitle>Admission saved — a few fee steps need attention</AlertTitle>
                <AlertDescription>
                  <ul className="mt-2 list-disc space-y-1 pl-4">
                    {warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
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
              <Link href={`/students/${created.id}/fees`}>
                <Button variant="outline">View fee account</Button>
              </Link>
              {whatsappLink && (
                <a
                  href={whatsappLink}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center gap-2 rounded-md bg-emerald-600 px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-emerald-700"
                >
                  <MessageCircle className="size-4" /> Send on WhatsApp
                </a>
              )}
              <Link href="/students">
                <Button variant="outline">Back to students</Button>
              </Link>
              <Button
                variant="outline"
                onClick={() => {
                  setCreated(null);
                  setWarnings([]);
                }}
              >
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
      {/* Screen header only — the printed admission form has its own
          PrintHeader ("Student Admission Form"). */}
      <div className="no-print">
        <PageHeader
          title="New Student Admission"
          description="Fill out the form below to enroll a new student."
        />
      </div>
      <StudentForm
        onDone={(result, feeWarnings) => {
          setCreated(result);
          setWarnings(feeWarnings);
        }}
        onCancel={() => window.history.back()}
      />
    </div>
  );
}
