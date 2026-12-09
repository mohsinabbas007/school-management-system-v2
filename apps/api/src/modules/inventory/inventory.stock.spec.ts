import {
  canIssue,
  deriveStock,
  deriveStocks,
  isLowStock,
  stockAfterOut,
  totalValuation,
  variantValue,
} from './inventory.stock';

describe('inventory stock maths', () => {
  it('derives stock as the sum of signed movements', () => {
    expect(deriveStock([{ quantity: 10 }, { quantity: -3 }, { quantity: 2 }, { quantity: -1 }])).toBe(8);
    expect(deriveStock([])).toBe(0);
  });

  it('derives per-variant stocks from a flat movement list', () => {
    const stocks = deriveStocks([
      { variantId: 'a', quantity: 5 },
      { variantId: 'b', quantity: 2 },
      { variantId: 'a', quantity: -2 },
    ]);
    expect(stocks.get('a')).toBe(3);
    expect(stocks.get('b')).toBe(2);
    expect(stocks.get('missing')).toBeUndefined();
  });

  it('rejects issuing more than the available stock', () => {
    expect(canIssue(5, 5)).toBe(true);
    expect(canIssue(5, 6)).toBe(false);
    expect(canIssue(0, 1)).toBe(false);
    expect(canIssue(5, 0)).toBe(false);
    expect(canIssue(5, -1)).toBe(false);
    expect(canIssue(5, 1.5)).toBe(false);
  });

  it('flags low stock at or below the threshold', () => {
    expect(isLowStock(5, 5)).toBe(true);
    expect(isLowStock(4, 5)).toBe(true);
    expect(isLowStock(6, 5)).toBe(false);
    expect(isLowStock(0, 0)).toBe(true);
  });

  it('computes the remaining stock after an out-movement, or null when negative', () => {
    expect(stockAfterOut(10, 4)).toBe(6);
    expect(stockAfterOut(10, 10)).toBe(0);
    expect(stockAfterOut(10, 11)).toBeNull();
    expect(stockAfterOut(0, 1)).toBeNull();
  });

  it('values stock at the last purchase cost', () => {
    expect(variantValue({ stock: 4, lastUnitCostMinor: 2500 })).toBe(10000);
    expect(variantValue({ stock: 0, lastUnitCostMinor: 2500 })).toBe(0);
    expect(variantValue({ stock: 3, lastUnitCostMinor: 0 })).toBe(0);
    expect(
      totalValuation([
        { stock: 4, lastUnitCostMinor: 2500 },
        { stock: 2, lastUnitCostMinor: 1000 },
      ]),
    ).toBe(12000);
  });
});
