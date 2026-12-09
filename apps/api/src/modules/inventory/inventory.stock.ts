/**
 * Pure stock maths for Module 8 — Inventory.
 *
 * These functions have no database or framework dependency, so they are
 * unit-tested directly (inventory.stock.spec.ts). The rules are stated
 * once, here:
 *
 * - Stock on hand for a variant is DERIVED: the sum of its stock-movement
 *   quantities (positive in, negative out). There is no stored counter
 *   that can drift.
 * - Stock may never go negative: an issue/sale/negative adjustment is
 *   rejected when the available stock is smaller than the requested
 *   quantity.
 * - Low stock = derived stock at or below the variant's threshold.
 * - Valuation uses the last purchase cost: stock × lastUnitCostMinor per
 *   variant (last-cost method — documented in docs/module-8-inventory.md).
 */

/** One movement's contribution to a variant's stock. */
export interface MovementQuantity {
  quantity: number;
}

/** Derived stock on hand for one variant. */
export function deriveStock(movements: MovementQuantity[]): number {
  return movements.reduce((sum, m) => sum + m.quantity, 0);
}

/** Derived stock per variant, from a flat list of movements. */
export function deriveStocks(
  movements: (MovementQuantity & { variantId: string })[],
): Map<string, number> {
  const stocks = new Map<string, number>();
  for (const m of movements) {
    stocks.set(m.variantId, (stocks.get(m.variantId) ?? 0) + m.quantity);
  }
  return stocks;
}

/** Whether a requested out-quantity can be taken from the current stock. */
export function canIssue(stock: number, quantity: number): boolean {
  return Number.isInteger(quantity) && quantity > 0 && quantity <= stock;
}

/** Whether a variant is at or below its low-stock threshold. */
export function isLowStock(stock: number, threshold: number): boolean {
  return stock <= threshold;
}

/** One variant's contribution to the valuation report. */
export interface ValuationVariantInput {
  stock: number;
  lastUnitCostMinor: number;
}

/** Value of one variant's stock at its last purchase cost. */
export function variantValue(variant: ValuationVariantInput): number {
  return variant.stock * variant.lastUnitCostMinor;
}

/** Total valuation across variants. */
export function totalValuation(variants: ValuationVariantInput[]): number {
  return variants.reduce((sum, v) => sum + variantValue(v), 0);
}

/**
 * The stock that would remain after an out-movement, or null when the
 * movement would drive stock negative. Used to validate issues, sales
 * and negative adjustments before anything is written.
 */
export function stockAfterOut(stock: number, quantity: number): number | null {
  if (!canIssue(stock, quantity)) return null;
  return stock - quantity;
}
