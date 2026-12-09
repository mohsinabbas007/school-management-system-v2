import type { InvoiceStatus, PublicFeeStructure, PublicInvoice } from '@sms/shared';

/** Badge colours for an invoice status (shared by the fees pages). */
export function invoiceStatusClasses(status: InvoiceStatus): string {
  switch (status) {
    case 'PAID':
      return 'bg-accent/15 text-accent';
    case 'PARTIALLY_PAID':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'OVERDUE':
      return 'bg-destructive/10 text-destructive';
    case 'VOID':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
  }
}

export interface MonthComponents {
  monthly: number;
  admission: number;
  books: number;
  uniform: number;
  sports: number;
  fines: number;
  discount: number;
}

export const EMPTY_COMPONENTS: MonthComponents = {
  monthly: 0,
  admission: 0,
  books: 0,
  uniform: 0,
  sports: 0,
  fines: 0,
  discount: 0,
};

/**
 * Split an invoice's line items into the reference screen's components
 * (Phase 7). Discount lines are negative; fines stay visible as their own
 * (read-only) component so the panel's total always reconciles with the
 * invoice total. Inventory lines bundle books + uniform in one
 * description — a line that mentions only one of them goes there, a
 * combined line is shown under Books Fee (the full breakdown stays on
 * the invoice page).
 */
export function componentsFromInvoice(inv: PublicInvoice): MonthComponents {
  const out: MonthComponents = { ...EMPTY_COMPONENTS };
  for (const item of inv.items) {
    const d = item.description.toLowerCase();
    const amt = item.amountMinor;
    if (amt < 0) {
      out.discount += -amt;
      continue;
    }
    if (item.sourceType === 'INVENTORY') {
      if (d.includes('uniform') && !d.includes('book')) out.uniform += amt;
      else out.books += amt;
      continue;
    }
    if (d.includes('admission')) out.admission += amt;
    else if (d.includes('book')) out.books += amt;
    else if (d.includes('uniform')) out.uniform += amt;
    else if (d.includes('sport')) out.sports += amt;
    else if (d.includes('fine') || d.includes('late')) out.fines += amt;
    else out.monthly += amt;
  }
  return out;
}

/** Components of a class fee structure (no invoice yet for the month). */
export function componentsFromStructure(structure: PublicFeeStructure | undefined): MonthComponents {
  const out: MonthComponents = { ...EMPTY_COMPONENTS };
  if (!structure) return out;
  for (const c of structure.components) {
    const d = c.name.toLowerCase();
    if (c.isOptional) {
      if (d.includes('admission')) out.admission += c.amountMinor;
      else if (d.includes('book')) out.books += c.amountMinor;
      else if (d.includes('uniform')) out.uniform += c.amountMinor;
      else if (d.includes('sport')) out.sports += c.amountMinor;
      else out.monthly += c.amountMinor;
    } else {
      out.monthly += c.amountMinor;
    }
  }
  return out;
}
