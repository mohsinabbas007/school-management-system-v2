/**
 * InventoryService unit tests (Module 8) — tested with a mocked Prisma
 * layer (full flows against a real database are in
 * apps/api/test/inventory.e2e-spec.ts).
 */
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { FeesService } from '../fees/fees.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { StudentsService } from '../students/students.service';
import { InventoryService } from './inventory.service';
import { SaleInvoicePdfService } from './sale-invoice-pdf.service';

const admin = { id: 'admin-1', email: 'admin@school.local', role: 'SUPER_ADMIN' } as const;
const accountant = { id: 'acc-1', email: 'acc@school.local', role: 'ACCOUNTANT' } as const;
const teacher = { id: 't-1', email: 't@school.local', role: 'TEACHER' } as const;

const year = { id: 'year-1', startDate: new Date('2026-08-01'), name: '2026-27' };
const settingsRow = { timezone: 'Asia/Riyadh', currency: 'USD', invoiceDueDays: 14 };

function variantFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'var-1',
    itemId: 'item-1',
    name: 'M',
    sku: 'UN-SHIRT-M',
    unitPriceMinor: 2500,
    lowStockThreshold: 5,
    lastUnitCostMinor: 1800,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    item: { id: 'item-1', name: 'School Shirt', type: 'UNIFORM', isActive: true },
    ...overrides,
  };
}

function saleFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'sale-1',
    saleNo: 'SAL-2026-0001',
    studentId: 'stu-1',
    student: { firstName: 'Ayesha', lastName: 'Khan', admissionNo: 'ADM-2026-0001' },
    enrollment: { class: { name: 'Class-1' }, section: { name: 'A' } },
    saleDate: new Date('2026-12-08'),
    billingType: 'INVOICE',
    paymentMethod: null,
    status: 'COMPLETED',
    totalMinor: 5000,
    voidReason: null,
    voidedAt: null,
    issuedById: 'admin-1',
    lines: [
      {
        id: 'line-1',
        variantId: 'var-1',
        variant: variantFixture(),
        quantity: 2,
        unitPriceMinor: 2500,
        amountMinor: 5000,
      },
    ],
    charge: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('InventoryService (mocked Prisma)', () => {
  let service: InventoryService;
  let prisma: any;
  let tx: any;
  let audit: any;
  let students: any;
  let settings: any;
  let fees: any;

  beforeEach(async () => {
    tx = {
      $executeRaw: jest.fn(),
      inventoryPurchase: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn() },
      inventorySale: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        update: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
      inventoryCharge: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn(), update: jest.fn() },
      invoiceItem: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      invoice: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
      stockMovement: { createMany: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      inventoryItemVariant: { update: jest.fn() },
    };
    prisma = {
      inventoryItem: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
      inventoryItemVariant: { findFirst: jest.fn(), findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
      stockMovement: { findMany: jest.fn(), count: jest.fn(), create: jest.fn(), groupBy: jest.fn().mockResolvedValue([]) },
      inventoryPurchase: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
      inventorySale: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
      inventoryCharge: { findMany: jest.fn() },
      invoice: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      vendor: { findUnique: jest.fn() },
      student: { findFirst: jest.fn() },
      guardian: { findFirst: jest.fn() },
      studentGuardian: { findMany: jest.fn() },
      enrollment: { findFirst: jest.fn(), findMany: jest.fn() },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
      $executeRaw: jest.fn(),
    };
    audit = { write: jest.fn() };
    students = { currentAcademicYear: jest.fn().mockResolvedValue(year), teacherClassIds: jest.fn().mockResolvedValue([]) };
    settings = { getFull: jest.fn().mockResolvedValue(settingsRow) };
    fees = {
      addInventoryChargeLineInTx: jest.fn().mockResolvedValue({ lineId: 'line-item-1', totalMinor: 16200 }),
      removeInventoryChargeLineInTx: jest.fn().mockResolvedValue({ invoiceId: 'inv-1', totalMinor: 11200, removed: true }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InventoryService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: StudentsService, useValue: students },
        { provide: SettingsService, useValue: settings },
        { provide: FeesService, useValue: fees },
        {
          provide: SaleInvoicePdfService,
          useValue: { generate: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.4 fake')), store: jest.fn().mockResolvedValue('file-1'), readFile: jest.fn().mockResolvedValue(null) },
        },
      ],
    }).compile();
    service = module.get<InventoryService>(InventoryService);
  });

  // ── Items ───────────────────────────────────────────────────────────────

  it('rejects duplicate SKUs within one item', async () => {
    await expect(
      service.createItem(admin as never, {
        name: 'Shirt',
        type: 'UNIFORM',
        variants: [
          { name: 'M', sku: 'SAME', unitPriceMinor: 1000 },
          { name: 'L', sku: 'SAME', unitPriceMinor: 1000 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a SKU that already exists', async () => {
    prisma.inventoryItemVariant.findFirst.mockResolvedValue({ sku: 'UN-SHIRT-M' });
    await expect(
      service.createItem(admin as never, {
        name: 'Shirt',
        type: 'UNIFORM',
        variants: [{ name: 'M', sku: 'UN-SHIRT-M', unitPriceMinor: 1000 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('teachers cannot create items', async () => {
    await expect(
      service.createItem(teacher as never, {
        name: 'Shirt',
        type: 'UNIFORM',
        variants: [{ name: 'M', sku: 'UN-SHIRT-M', unitPriceMinor: 1000 }],
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // ── Purchases ───────────────────────────────────────────────────────────

  it('rejects a purchase dated in the future', async () => {
    await expect(
      service.createPurchase(accountant as never, {
        vendorId: 'ven-1',
        purchaseDate: '2999-01-01',
        lines: [{ variantId: 'var-1', quantity: 1, unitCostMinor: 100 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a purchase with the same variant twice', async () => {
    await expect(
      service.createPurchase(accountant as never, {
        vendorId: 'ven-1',
        purchaseDate: '2026-12-01',
        lines: [
          { variantId: 'var-1', quantity: 1, unitCostMinor: 100 },
          { variantId: 'var-1', quantity: 2, unitCostMinor: 100 },
        ],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a purchase from an unknown vendor', async () => {
    prisma.vendor.findUnique.mockResolvedValue(null);
    await expect(
      service.createPurchase(accountant as never, {
        vendorId: 'ven-1',
        purchaseDate: '2026-12-01',
        lines: [{ variantId: 'var-1', quantity: 1, unitCostMinor: 100 }],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates a PENDING purchase with the computed total', async () => {
    prisma.vendor.findUnique.mockResolvedValue({ id: 'ven-1', isActive: true });
    prisma.inventoryItemVariant.findMany.mockResolvedValue([variantFixture()]);
    tx.inventoryPurchase.create.mockImplementation(async ({ data }: any) => ({
      id: 'pur-1',
      ...data,
      purchaseNo: 'PUR-2026-0001',
      vendor: { name: 'Al-Noor Stationery' },
      lines: data.lines.create.map((l: any, i: number) => ({
        id: `pl-${i}`,
        ...l,
        variant: {
          name: 'M',
          sku: 'UN-SHIRT-M',
          itemId: 'item-1',
          item: { name: 'School Shirt — White' },
        },
      })),
      status: 'PENDING',
      receivedAt: null,
      receivedById: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    const result = await service.createPurchase(accountant as never, {
      vendorId: 'ven-1',
      purchaseDate: '2026-12-01',
      lines: [{ variantId: 'var-1', quantity: 10, unitCostMinor: 1800 }],
    });
    expect(result.status).toBe('PENDING');
    expect(result.totalMinor).toBe(18000);
    expect(result.purchaseNo).toBe('PUR-2026-0001');
    expect(tx.stockMovement.createMany).not.toHaveBeenCalled();
  });

  it('refuses to receive an already-received purchase', async () => {
    prisma.inventoryPurchase.findUnique.mockResolvedValue({
      id: 'pur-1',
      status: 'RECEIVED',
      lines: [],
    });
    await expect(service.receivePurchase(accountant as never, 'pur-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('refuses to cancel a received purchase', async () => {
    prisma.inventoryPurchase.findUnique.mockResolvedValue({
      id: 'pur-1',
      status: 'RECEIVED',
      lines: [],
    });
    await expect(service.cancelPurchase(accountant as never, 'pur-1')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  // ── Sales ───────────────────────────────────────────────────────────────

  function mockSalePrereqs(stock = 10) {
    prisma.student.findFirst.mockResolvedValue({ id: 'stu-1', deletedAt: null });
    prisma.enrollment.findFirst.mockResolvedValue({ id: 'enr-1', studentId: 'stu-1' });
    prisma.inventoryItemVariant.findMany.mockResolvedValue([variantFixture()]);
    prisma.stockMovement.groupBy.mockResolvedValue([
      { variantId: 'var-1', _sum: { quantity: stock } },
    ]);
  }

  function mockSaleTx(openInvoice: unknown) {
    const created = saleFixture();
    tx.inventorySale.create.mockImplementation(async ({ data }: any) => ({
      ...created,
      ...data,
      id: 'sale-1',
      lines: created.lines,
      charge: null,
    }));
    tx.inventoryCharge.create.mockImplementation(async ({ data }: any) => ({
      id: 'chg-1',
      ...data,
    }));
    tx.invoice.findMany.mockResolvedValue(openInvoice ? [openInvoice] : []);
    tx.inventorySale.findUniqueOrThrow.mockResolvedValue({
      ...created,
      charge: openInvoice
        ? {
            id: 'chg-1',
            saleId: 'sale-1',
            amountMinor: 5000,
            status: 'APPLIED',
            invoiceId: 'inv-1',
            invoice: { invoiceNo: 'INV-2026-0002' },
            invoiceItemId: 'line-item-1',
            appliedAt: new Date(),
            reversedAt: null,
          }
        : {
            id: 'chg-1',
            saleId: 'sale-1',
            amountMinor: 5000,
            status: 'PENDING',
            invoiceId: null,
            invoice: null,
            invoiceItemId: null,
            appliedAt: null,
            reversedAt: null,
          },
    });
  }

  const saleDto = {
    studentId: 'stu-1',
    saleDate: '2026-12-08',
    billingType: 'INVOICE' as const,
    lines: [{ variantId: 'var-1', quantity: 2 }],
  };

  it('rejects a sale with more quantity than the derived stock', async () => {
    mockSalePrereqs(1);
    await expect(service.createSale(accountant as never, saleDto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(tx.inventorySale.create).not.toHaveBeenCalled();
  });

  it('rejects a direct sale without a payment method', async () => {
    await expect(
      service.createSale(accountant as never, {
        studentId: 'stu-1',
        saleDate: '2026-12-08',
        billingType: 'DIRECT' as const,
        lines: [{ variantId: 'var-1', quantity: 1 }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an invoice sale carrying a payment method', async () => {
    await expect(
      service.createSale(accountant as never, {
        ...saleDto,
        paymentMethod: 'CASH' as const,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a sale for a student with no active enrolment', async () => {
    prisma.student.findFirst.mockResolvedValue({ id: 'stu-1', deletedAt: null });
    prisma.enrollment.findFirst.mockResolvedValue(null);
    await expect(service.createSale(accountant as never, saleDto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('attaches the charge to an open invoice when one exists', async () => {
    mockSalePrereqs(10);
    mockSaleTx({ id: 'inv-1', invoiceNo: 'INV-2026-0002', status: 'PARTIALLY_PAID', periodLabel: '2026-12' });
    const result = await service.createSale(accountant as never, saleDto);
    expect(result.totalMinor).toBe(5000);
    expect(result.charge?.status).toBe('APPLIED');
    expect(result.charge?.invoiceNo).toBe('INV-2026-0002');
    expect(fees.addInventoryChargeLineInTx).toHaveBeenCalledWith(
      expect.anything(),
      'inv-1',
      'chg-1',
      'School Shirt (M) × 2',
      5000,
      'acc-1',
    );
    // Stock went out as an ISSUE movement (negative quantity).
    const movements = tx.stockMovement.createMany.mock.calls[0][0].data;
    expect(movements).toHaveLength(1);
    expect(movements[0].type).toBe('ISSUE');
    expect(movements[0].quantity).toBe(-2);
  });

  it('charges a December sale to the December invoice, not a later open one', async () => {
    mockSalePrereqs(10);
    // findMany returns newest first (periodLabel desc): a January invoice
    // exists, but the December sale must attach to the December invoice.
    tx.invoice.findMany.mockResolvedValue([
      { id: 'inv-jan', invoiceNo: 'INV-2026-0009', status: 'ISSUED', periodLabel: '2027-01' },
      { id: 'inv-dec', invoiceNo: 'INV-2026-0002', status: 'ISSUED', periodLabel: '2026-12' },
    ]);
    const created = saleFixture();
    tx.inventorySale.create.mockImplementation(async ({ data }: any) => ({
      ...created,
      ...data,
      id: 'sale-1',
      lines: created.lines,
      charge: null,
    }));
    tx.inventoryCharge.create.mockImplementation(async ({ data }: any) => ({ id: 'chg-1', ...data }));
    tx.inventorySale.findUniqueOrThrow.mockResolvedValue({
      ...created,
      charge: {
        id: 'chg-1',
        saleId: 'sale-1',
        amountMinor: 5000,
        status: 'APPLIED',
        invoiceId: 'inv-dec',
        invoice: { invoiceNo: 'INV-2026-0002' },
        invoiceItemId: 'line-item-1',
        appliedAt: new Date(),
        reversedAt: null,
      },
    });
    const result = await service.createSale(accountant as never, saleDto);
    expect(result.charge?.status).toBe('APPLIED');
    expect(fees.addInventoryChargeLineInTx).toHaveBeenCalledWith(
      expect.anything(),
      'inv-dec',
      'chg-1',
      'School Shirt (M) × 2',
      5000,
      'acc-1',
    );
  });

  it('leaves the charge PENDING when no invoice is open', async () => {
    mockSalePrereqs(10);
    mockSaleTx(null);
    const result = await service.createSale(accountant as never, saleDto);
    expect(result.charge?.status).toBe('PENDING');
    expect(result.charge?.invoiceId).toBeNull();
    expect(fees.addInventoryChargeLineInTx).not.toHaveBeenCalled();
  });

  it('snapshots the variant price at sale time', async () => {
    mockSalePrereqs(10);
    mockSaleTx(null);
    await service.createSale(accountant as never, saleDto);
    const created = tx.inventorySale.create.mock.calls[0][0].data;
    expect(created.lines.create[0].unitPriceMinor).toBe(2500);
    expect(created.totalMinor).toBe(5000);
  });

  // ── Void ────────────────────────────────────────────────────────────────

  it('voiding a sale restores stock and reverses an applied charge', async () => {
    const sale = saleFixture({
      charge: {
        id: 'chg-1',
        saleId: 'sale-1',
        amountMinor: 5000,
        status: 'APPLIED',
        invoiceId: 'inv-1',
        invoice: { invoiceNo: 'INV-2026-0002' },
        invoiceItemId: 'line-item-1',
        appliedAt: new Date(),
        reversedAt: null,
      },
    });
    prisma.inventorySale.findUnique.mockResolvedValue(sale);
    tx.inventorySale.update.mockImplementation(async ({ data }: any) => ({ ...sale, ...data }));
    const result = await service.voidSale(accountant as never, 'sale-1', { reason: 'Wrong size' });
    expect(result.status).toBe('VOID');
    const movements = tx.stockMovement.createMany.mock.calls[0][0].data;
    expect(movements[0].type).toBe('RETURN');
    expect(movements[0].quantity).toBe(2);
    expect(fees.removeInventoryChargeLineInTx).toHaveBeenCalledWith(expect.anything(), 'line-item-1');
    expect(tx.inventoryCharge.update).toHaveBeenCalledWith({
      where: { id: 'chg-1' },
      data: { status: 'REVERSED', reversedAt: expect.any(Date) },
    });
  });

  it('voiding a sale with a pending charge just reverses the charge', async () => {
    const sale = saleFixture({
      charge: {
        id: 'chg-1',
        saleId: 'sale-1',
        amountMinor: 5000,
        status: 'PENDING',
        invoiceId: null,
        invoice: null,
        invoiceItemId: null,
        appliedAt: null,
        reversedAt: null,
      },
    });
    prisma.inventorySale.findUnique.mockResolvedValue(sale);
    tx.inventorySale.update.mockImplementation(async ({ data }: any) => ({ ...sale, ...data }));
    await service.voidSale(accountant as never, 'sale-1', { reason: 'Cancelled' });
    expect(fees.removeInventoryChargeLineInTx).not.toHaveBeenCalled();
    expect(tx.inventoryCharge.update).toHaveBeenCalled();
  });

  it('refuses to void an already-void sale', async () => {
    prisma.inventorySale.findUnique.mockResolvedValue(saleFixture({ status: 'VOID' }));
    await expect(
      service.voidSale(accountant as never, 'sale-1', { reason: 'Again' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // ── Adjustments & charges ───────────────────────────────────────────────

  it('rejects a zero stock adjustment', async () => {
    await expect(
      service.adjustStock(accountant as never, { variantId: 'var-1', quantityDelta: 0, reason: 'No-op' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an adjustment that would take stock below zero', async () => {
    prisma.inventoryItemVariant.findUnique.mockResolvedValue(variantFixture());
    tx.stockMovement.groupBy.mockResolvedValue([{ variantId: 'var-1', _sum: { quantity: 1 } }]);
    await expect(
      service.adjustStock(accountant as never, {
        variantId: 'var-1',
        quantityDelta: -2,
        reason: 'Write-off',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('attaches pending charges at invoice generation and skips voided sales', async () => {
    const pending = [
      {
        id: 'chg-1',
        amountMinor: 5000,
        sale: {
          status: 'COMPLETED',
          lines: [
            { variant: variantFixture(), quantity: 2 },
          ],
        },
      },
      {
        id: 'chg-2',
        amountMinor: 3000,
        sale: { status: 'VOID', lines: [] },
      },
    ];
    tx.inventoryCharge.findMany.mockResolvedValue(pending);
    const result = await service.attachPendingChargesInTx(tx, 'enr-1', 'inv-9', 'admin-1');
    expect(result).toEqual({ attachedCount: 1, attachedMinor: 5000 });
    expect(fees.addInventoryChargeLineInTx).toHaveBeenCalledTimes(1);
    expect(fees.addInventoryChargeLineInTx).toHaveBeenCalledWith(
      tx,
      'inv-9',
      'chg-1',
      'School Shirt (M) × 2',
      5000,
      'admin-1',
    );
    expect(tx.inventoryCharge.update).toHaveBeenCalledTimes(1);
  });

  it('returns an empty low-stock list when everything is above threshold', async () => {
    prisma.inventoryItemVariant.findMany.mockResolvedValue([variantFixture()]);
    prisma.stockMovement.groupBy.mockResolvedValue([
      { variantId: 'var-1', _sum: { quantity: 10 } },
    ]);
    await expect(service.lowStock(admin as never)).resolves.toEqual([]);
  });

  it('flags variants at or below threshold in the low-stock list', async () => {
    prisma.inventoryItemVariant.findMany.mockResolvedValue([
      variantFixture(),
      variantFixture({ id: 'var-2', sku: 'UN-SHIRT-L', name: 'L' }),
    ]);
    prisma.stockMovement.groupBy.mockResolvedValue([
      { variantId: 'var-1', _sum: { quantity: 5 } },
      { variantId: 'var-2', _sum: { quantity: 20 } },
    ]);
    const rows = await service.lowStock(admin as never);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.variantSku).toBe('UN-SHIRT-M');
    expect(rows[0]?.stock).toBe(5);
  });

  it('values stock at the last purchase cost', async () => {
    prisma.inventoryItem.findMany.mockResolvedValue([
      {
        id: 'item-1',
        name: 'School Shirt',
        type: 'UNIFORM',
        variants: [variantFixture(), variantFixture({ id: 'var-2', name: 'L', sku: 'UN-SHIRT-L', lastUnitCostMinor: 2000 })],
      },
    ]);
    prisma.stockMovement.groupBy.mockResolvedValue([
      { variantId: 'var-1', _sum: { quantity: 4 } },
      { variantId: 'var-2', _sum: { quantity: 2 } },
    ]);
    const report = await service.valuationReport(accountant as never);
    // 4 × 1800 + 2 × 2000 = 11200
    expect(report.totalMinor).toBe(11200);
    expect(report.totalUnits).toBe(6);
  });
});
