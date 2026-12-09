'use client';

import { useSettings } from '@/lib/settings-context';
import { SchoolLogo } from '@/components/ui/school-logo';

/**
 * Shared print header + footer (Phase 2 Step 7).
 *
 * Rendered only on paper (`.print-only`): the school logo + name + contact
 * line at the top, a document title/subtitle, and a footer with the print
 * date at the bottom of every printed page. Screen readers and the screen
 * layout never see it — pages keep their own on-screen header.
 */
export function PrintHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  const { settings } = useSettings();
  const schoolName = settings?.schoolName ?? 'Qaid E Azam Model School';
  const contact = [settings?.address, settings?.phone, settings?.email].filter(Boolean).join(' · ');
  const printedOn = new Date().toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return (
    <>
      <div className="print-only print-header">
        <div className="print-header-brand">
          <SchoolLogo imgClassName="print-header-logo" iconClassName="print-header-logo" />
          <div className="print-header-school">
            <p className="print-header-name">{schoolName}</p>
            {contact && <p className="print-header-contact">{contact}</p>}
          </div>
          <div className="print-header-meta">
            <p className="print-header-meta-label">Printed on</p>
            <p className="print-header-meta-value">{printedOn}</p>
          </div>
        </div>
        <div className="print-header-doc">
          <p className="print-header-title">{title}</p>
          {subtitle && <p className="print-header-subtitle">{subtitle}</p>}
        </div>
      </div>
      <div className="print-only print-footer">
        {schoolName} · Printed on {printedOn}
      </div>
    </>
  );
}
