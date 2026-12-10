'use client';

import { computeAdmissionFeeSummary, formatMoney } from '@sms/shared';

/**
 * Shared paper admission form (Phase 9).
 *
 * One component used by both admission prints — the new-student form's
 * "Print Form" and the student profile's "Print admission form" — so the
 * paper form is always the same clean document.
 *
 * What a parent / the school office actually needs on paper:
 *   - Student Details (only fields that have a value — no "—" rows)
 *   - Parent & Contact (only columns at least one guardian fills in)
 *   - Fee Details (monthly fee, discount, one-time charges, total payable)
 *   - Declaration + signature lines
 *
 * Deliberately NOT printed: this month's attendance, documents, enrolment
 * history, internal IDs/codes, "Auto-generated" placeholders, admin-only
 * notes (login status, "allowed to pick up"), or empty fields.
 */

export interface AdmissionPrintGuardian {
  name: string;
  relationship: string;
  cnic?: string | null;
  whatsapp?: string | null;
  email?: string | null;
}

export interface AdmissionPrintFeeCharge {
  label: string;
  amountMinor: number;
}

export interface AdmissionPrintFees {
  /** Monthly fee in minor units (null when unknown — section is skipped). */
  monthlyFeeMinor?: number | null;
  /** Flat discount in minor units (applies to the monthly fee). */
  discountAmountMinor?: number | null;
  /** Percentage discount (applies to the monthly fee). */
  discountPercent?: number | null;
  /** One-time charges at admission (only non-zero ones are passed in). */
  oneTime: AdmissionPrintFeeCharge[];
}

export interface AdmissionPrintStudent {
  fullName: string;
  dateOfBirth: string;
  gender: string;
  placeOfBirth?: string | null;
  religion?: string | null;
  bloodGroup?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  admissionNo?: string | null;
  admissionDate: string;
  className: string;
  sectionName?: string | null;
  rollNo?: number | null;
}

export function AdmissionPrintView({
  student,
  guardians,
  fees,
  currency,
  photoSrc,
}: {
  student: AdmissionPrintStudent;
  guardians: AdmissionPrintGuardian[];
  fees?: AdmissionPrintFees | null;
  currency: string;
  photoSrc?: string | null;
}) {
  const detailRows: [string, string][] = [
    ['Full Name', student.fullName],
    ['Date of Birth', student.dateOfBirth],
    ['Gender', student.gender],
    ['Place of Birth', student.placeOfBirth ?? ''],
    ['Religion', student.religion ?? ''],
    ['Blood Group', student.bloodGroup ?? ''],
    ['Email', student.email ?? ''],
    ['Phone', student.phone ?? ''],
    ['Home Address', student.address ?? ''],
    ['Admission No.', student.admissionNo ?? ''],
    ['Admission Date', student.admissionDate],
    [
      'Class',
      [
        student.className,
        student.sectionName ? `Section ${student.sectionName}` : '',
        student.rollNo != null ? `Roll No. ${student.rollNo}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ],
  ].filter((row): row is [string, string] => (row[1] ?? '').trim() !== '');

  const showCnic = guardians.some((g) => (g.cnic ?? '').trim() !== '');
  const showWhatsapp = guardians.some((g) => (g.whatsapp ?? '').trim() !== '');
  const showEmail = guardians.some((g) => (g.email ?? '').trim() !== '');

  const monthlyMinor = fees?.monthlyFeeMinor ?? null;
  const { discountMinor, monthlyAfterDiscount, oneTimeTotal, totalPayableOnAdmission } =
    computeAdmissionFeeSummary({
      monthlyFeeMinor: monthlyMinor,
      discountAmountMinor: fees?.discountAmountMinor ?? null,
      discountPercent: fees?.discountPercent ?? null,
      oneTime: fees?.oneTime ?? [],
    });
  const hasFeeSection =
    monthlyMinor != null || (fees?.oneTime ?? []).length > 0;

  return (
    <div className="space-y-5 text-sm">
      {/* Student details + photo */}
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0 flex-1">
          <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">
            Student Details
          </h3>
          <table className="w-full">
            <tbody>
              {detailRows.map(([label, value]) => (
                <tr key={label}>
                  <td className="w-40 py-1 pr-3 font-semibold whitespace-nowrap">{label}</td>
                  <td className="py-1">{value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="shrink-0 text-center">
          {photoSrc ? (
            <img src={photoSrc} alt="Student photo" className="h-36 w-28 border object-cover" />
          ) : (
            <div className="flex h-36 w-28 flex-col items-center justify-center border border-dashed text-xs text-muted-foreground">
              <span>Photo</span>
              <span className="mt-1 px-2">Paste photo here</span>
            </div>
          )}
        </div>
      </div>

      {/* Parent & contact */}
      <div>
        <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">
          Parent &amp; Contact
        </h3>
        {guardians.length === 0 ? (
          <table className="w-full">
            <tbody>
              {[1, 2].map((n) => (
                <tr key={n}>
                  <td className="w-40 py-3 pr-3 font-semibold whitespace-nowrap">
                    Guardian {n} — Name
                  </td>
                  <td className="border-b py-3" />
                </tr>
              ))}
              <tr>
                <td className="w-40 py-3 pr-3 font-semibold whitespace-nowrap">Phone</td>
                <td className="border-b py-3" />
              </tr>
            </tbody>
          </table>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-left">
                <th className="py-1 pr-3 font-semibold">Name</th>
                <th className="py-1 pr-3 font-semibold">Relationship</th>
                {showCnic && <th className="py-1 pr-3 font-semibold">CNIC</th>}
                {showWhatsapp && <th className="py-1 pr-3 font-semibold">WhatsApp</th>}
                {showEmail && <th className="py-1 font-semibold">Email</th>}
              </tr>
            </thead>
            <tbody>
              {guardians.map((g, i) => (
                <tr key={i}>
                  <td className="py-1 pr-3">{g.name}</td>
                  <td className="py-1 pr-3">{g.relationship}</td>
                  {showCnic && <td className="py-1 pr-3">{g.cnic ?? ''}</td>}
                  {showWhatsapp && <td className="py-1 pr-3">{g.whatsapp ?? ''}</td>}
                  {showEmail && <td className="py-1">{g.email ?? ''}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Fee details */}
      {hasFeeSection && (
        <div>
          <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">
            Fee Details
          </h3>
          <table className="w-full">
            <tbody>
              {monthlyMinor != null && (
                <tr>
                  <td className="w-64 py-1 pr-3 font-semibold">Monthly Fee</td>
                  <td className="py-1">{formatMoney(monthlyMinor, currency)}</td>
                </tr>
              )}
              {discountMinor > 0 && (
                <tr>
                  <td className="w-64 py-1 pr-3 font-semibold">Discount</td>
                  <td className="py-1">
                    −{formatMoney(discountMinor, currency)}
                    {fees?.discountPercent != null && fees.discountPercent > 0
                      ? ` (${fees.discountPercent}%)`
                      : ''}
                  </td>
                </tr>
              )}
              {monthlyAfterDiscount != null && discountMinor > 0 && (
                <tr>
                  <td className="w-64 py-1 pr-3 font-semibold">Monthly Fee after discount</td>
                  <td className="py-1">{formatMoney(monthlyAfterDiscount, currency)}</td>
                </tr>
              )}
              {(fees?.oneTime ?? []).map((charge) => (
                <tr key={charge.label}>
                  <td className="w-64 py-1 pr-3 font-semibold">{charge.label}</td>
                  <td className="py-1">{formatMoney(charge.amountMinor, currency)}</td>
                </tr>
              ))}
              {totalPayableOnAdmission != null && oneTimeTotal > 0 && (
                <tr>
                  <td className="w-64 py-1 pr-3 font-semibold">Total payable on admission</td>
                  <td className="py-1 font-semibold">
                    {formatMoney(totalPayableOnAdmission, currency)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Declaration + signatures */}
      <div>
        <h3 className="mb-2 text-sm font-bold tracking-wide text-[#0f2a44] uppercase">
          Declaration
        </h3>
        <p>
          I hereby declare that the information given above is true and correct to the best of
          my knowledge. I agree to abide by the rules and regulations of the school and to pay
          the fees on time.
        </p>
      </div>
      <div className="flex justify-between pt-10">
        <p>
          ____________________
          <br />
          Parent / Guardian Signature
        </p>
        <p>
          ____________________
          <br />
          Date
        </p>
        <p>
          ____________________
          <br />
          School Office
        </p>
      </div>
    </div>
  );
}
