import type {
  InventoryChargeStatus,
  InventoryItemType,
  PurchaseStatus,
  InventorySaleStatus,
  StockMovementType,
} from '@sms/shared';

/** Badge colours for a purchase status (shared by the inventory pages). */
export function purchaseStatusClasses(status: PurchaseStatus): string {
  switch (status) {
    case 'RECEIVED':
      return 'bg-accent/15 text-accent';
    case 'PENDING':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'CANCELLED':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

/** Badge colours for a sale status. */
export function saleStatusClasses(status: InventorySaleStatus): string {
  switch (status) {
    case 'COMPLETED':
      return 'bg-accent/15 text-accent';
    case 'VOID':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

/** Badge colours for an invoice-charge status. */
export function chargeStatusClasses(status: InventoryChargeStatus): string {
  switch (status) {
    case 'APPLIED':
      return 'bg-accent/15 text-accent';
    case 'PENDING':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'REVERSED':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

/** Badge colours for an item type. */
export function itemTypeClasses(type: InventoryItemType): string {
  switch (type) {
    case 'BOOK':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-400';
    case 'UNIFORM':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-400';
    case 'OTHER':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

/** Badge colours for a stock-movement type. */
export function movementTypeClasses(type: StockMovementType): string {
  switch (type) {
    case 'PURCHASE':
      return 'bg-accent/15 text-accent';
    case 'ISSUE':
    case 'SALE':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-400';
    case 'RETURN':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-400';
    case 'ADJUSTMENT':
      return 'bg-muted text-muted-foreground';
    default:
      return 'bg-muted text-muted-foreground';
  }
}

/** Low-stock badge (shown when stock is at or below the threshold). */
export function lowStockClasses(): string {
  return 'bg-destructive/10 text-destructive';
}
