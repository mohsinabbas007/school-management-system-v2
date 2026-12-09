'use client';

import { Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * Print button (shared by every module).
 *
 * Opens the browser print dialog (window.print()). The print stylesheet in
 * globals.css hides the app chrome (sidebar, top bar) and anything marked
 * `.no-print`, shows `.print-only` paper headers, and formats the page
 * for A4 — so any page can offer a clean paper copy without a server-side
 * PDF. Use it wherever printing might be needed: admission forms, report
 * cards, fee invoices/receipts, expense reports, salary slips.
 *
 * The button hides itself on paper (.no-print), so it never appears in
 * the printout.
 */
export function PrintButton({
  label = 'Print',
  variant = 'outline',
  size = 'sm',
  className,
}: {
  label?: string;
  variant?: 'default' | 'accent' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
  size?: 'default' | 'sm' | 'lg' | 'icon';
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={`no-print ${className ?? ''}`}
      onClick={() => window.print()}
      aria-label={label}
    >
      <Printer className="size-4" />
      {label}
    </Button>
  );
}
