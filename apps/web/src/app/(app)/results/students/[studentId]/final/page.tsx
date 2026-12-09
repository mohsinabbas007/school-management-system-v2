'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { type FinalResultCardData } from '@sms/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Card, CardContent } from '@/components/ui/card';
import { PrintButton } from '@/components/ui/print-button';
import { PrintHeader } from '@/components/ui/print-header';
import { api, ApiClientError, type StudentDetail } from '@/lib/api-client';

/**
 * Final (annual) Result card (Phase 8): one per student per academic year.
 * Each term with a published result contributes a row (obtained / max /
 * % / grade); the Final row is the aggregate of ALL the student's
 * published marks in the year (total obtained ÷ total max × 100), not an
 * average of the term percentages.
 */
export default function FinalResultCardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-24" role="status">
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading final result" />
        </div>
      }
    >
      <FinalResultCardContent />
    </Suspense>
  );
}

function FinalResultCardContent() {
  const params = useParams<{ studentId: string }>();
  const studentId = params.studentId;

  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [card, setCard] = useState<FinalResultCardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [studentData, finalCard] = await Promise.all([
          api.getStudent(studentId),
          api.getFinalResultCard(studentId),
        ]);
        if (!cancelled) {
          setStudent(studentData);
          setCard(finalCard);
        }
      } catch (err) {
        if (!cancelled) {
          setNotice(err instanceof ApiClientError ? err.message : 'Could not load the final result.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" role="status">
        <Loader2 className="size-6 animate-spin text-muted-foreground" aria-label="Loading final result" />
      </div>
    );
  }

  if (!student || !card) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{notice ?? 'Student not found.'}</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-6">
      <PrintHeader
        title="Final Result Card"
        subtitle={`${student.firstName} ${student.lastName} · ${student.admissionNo} · ${card.academicYearName}`}
      />
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href={`/results/students/${studentId}`} className="text-sm text-primary hover:underline">
            ← Term report cards
          </Link>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">
            {student.firstName} {student.lastName}
          </h2>
          <p className="text-muted-foreground">
            {student.admissionNo} • Final result • {card.academicYearName}
          </p>
        </div>
        <PrintButton label="Print final result" />
      </div>

      {notice && (
        <Alert variant="destructive" className="no-print">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {card.terms.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            No published results yet for this student in {card.academicYearName}.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="space-y-6 pt-6">
            <div className="text-center">
              <h3 className="text-xl font-bold">{card.schoolName}</h3>
              <p className="text-lg font-semibold">FINAL RESULT CARD</p>
              <p className="text-sm text-muted-foreground">Academic year {card.academicYearName}</p>
            </div>

            <div className="grid gap-2 text-sm sm:grid-cols-2">
              <p>
                <span className="text-muted-foreground">Student: </span>
                <span className="font-medium">
                  {card.student.firstName} {card.student.lastName} ({card.student.admissionNo})
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">Class: </span>
                <span className="font-medium">
                  {card.student.className} — {card.student.sectionName}
                  {card.student.rollNo !== null ? ` • Roll No: ${card.student.rollNo}` : ''}
                </span>
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Term</th>
                    <th className="py-2 pr-3 font-medium">Exams</th>
                    <th className="py-2 pr-3 font-medium">Obtained</th>
                    <th className="py-2 pr-3 font-medium">Max</th>
                    <th className="py-2 pr-3 font-medium">%</th>
                    <th className="py-2 font-medium">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {card.terms.map((t) => (
                    <tr key={t.termId} className="border-b last:border-0">
                      <td className="py-2 pr-3 font-medium">{t.termName}</td>
                      <td className="py-2 pr-3">{t.examCount}</td>
                      <td className="py-2 pr-3">{t.totalObtained}</td>
                      <td className="py-2 pr-3">{t.totalMax}</td>
                      <td className="py-2 pr-3 font-semibold">{t.percent}%</td>
                      <td className="py-2 font-semibold">{t.grade}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 font-semibold">
                    <td className="py-2 pr-3">Final</td>
                    <td className="py-2 pr-3">—</td>
                    <td className="py-2 pr-3">{card.overall.totalObtained}</td>
                    <td className="py-2 pr-3">{card.overall.totalMax}</td>
                    <td className="py-2 pr-3">{card.overall.percent}%</td>
                    <td className="py-2">{card.overall.grade}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p className="text-xs text-muted-foreground">
              Final % is the aggregate of all published marks in the year (total obtained ÷ total max ×
              100), not an average of the term percentages.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
