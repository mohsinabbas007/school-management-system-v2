'use client';

import { formatMoney, type PublicInvoiceItem } from '@sms/shared';
import { SchoolLogo } from '@/components/ui/school-logo';
import { useSettings } from '@/lib/settings-context';

export interface ThreeCopyReceiptData {
  studentName: string;
  admissionNo: string;
  className: string;
  fatherName: string | null;
  invoiceNo: string;
  periodLabel: string;
  date: string;
  items: PublicInvoiceItem[];
  netPayableMinor: number;
  statusLabel: string;
  outstandingMinor: number;
  /** Bank details from Settings; shown only when an IBAN is set. */
  bankName: string | null;
  accountTitle: string | null;
  bankIban: string | null;
}

const COPIES = ['School Copy', 'Student Copy', 'Bank Copy'] as const;

/**
 * Three-copy fee receipt (Phase 7) — School / Student / Bank copies
 * side by side, like the reference school's receipt. Rendered only on
 * paper (`.print-only`); the single-receipt PDF download is untouched.
 * Bank IBAN shows only when the school set it in Settings — never an
 * invented IBAN.
 */
export function ThreeCopyReceipt({ data }: { data: ThreeCopyReceiptData }) {
  const { settings } = useSettings();
  const schoolName = settings?.schoolName ?? 'Qaid E Azam Model School';
  const contact = [settings?.address, settings?.phone, settings?.email].filter(Boolean).join(' · ');
  const currency = settings?.currency ?? 'PKR';

  return (
    <div className="print-only three-copy-receipt">
      {COPIES.map((copy) => (
        <section key={copy} className="three-copy">
          <div className="three-copy-head">
            <SchoolLogo imgClassName="three-copy-logo" iconClassName="three-copy-logo" />
            <div className="min-w-0">
              <p className="three-copy-school">{schoolName}</p>
              {contact && <p className="three-copy-contact">{contact}</p>}
            </div>
          </div>
          <p className="three-copy-label">{copy}</p>
          <dl className="three-copy-facts">
            <div>
              <dt>Student ID:</dt>
              <dd>{data.admissionNo}</dd>
            </div>
            <div>
              <dt>Date:</dt>
              <dd>{data.date}</dd>
            </div>
            {data.bankIban && (
              <div>
                <dt>Bank IBAN:</dt>
                <dd>{data.bankIban}</dd>
              </div>
            )}
          </dl>
          <div className="three-copy-student">
            <p>
              <span>Student Name:</span> {data.studentName}
            </p>
            <p>
              <span>Class:</span> {data.className}
            </p>
            <p>
              <span>Father&apos;s Name:</span> {data.fatherName ?? '—'}
            </p>
          </div>
          <p className="three-copy-month">Fee for Month: {data.periodLabel}</p>
          <table className="three-copy-table">
            <thead>
              <tr>
                <th>Description</th>
                <th className="text-right">Amount (PKR)</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.description}</td>
                  <td className="text-right">{formatMoney(item.amountMinor, currency)}</td>
                </tr>
              ))}
              <tr className="three-copy-total">
                <td>Net Payable</td>
                <td className="text-right">{formatMoney(data.netPayableMinor, currency)}</td>
              </tr>
            </tbody>
          </table>
          <p className="three-copy-status">
            Status: <strong>{data.statusLabel}</strong>
          </p>
          <p className="three-copy-outstanding">
            Outstanding: {formatMoney(data.outstandingMinor, currency)}
          </p>
          <div className="three-copy-signatures">
            <p>Student/Parent Signature</p>
            <p>Accountant Signature</p>
          </div>
        </section>
      ))}
    </div>
  );
}
