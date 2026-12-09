/**
 * Unit tests for Module 4 — Fees.
 *
 * Pure money maths is tested directly (fees.money.ts); service rules are
 * tested with a mocked Prisma layer (full flows against a real database
 * live in test/fees.e2e-spec.ts).
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { StudentsService } from '../students/students.service';
import { InventoryService } from '../inventory/inventory.service';
import { ReceiptPdfService } from './receipt-pdf.service';
import { FeesService } from './fees.service';
import {
  addDays,
  computeDiscountLines,
  computeLateFine,
  deriveInvoiceStatus,
  outstandingBalance,
  parseDateString,
  periodLabelForDate,
  storedStatusAfterPayment,
  sumPostedPayments,
} from './fees.money';

describe('fees.money (pure maths)', () => {
  describe('computeDiscountLines', () => {
    it('applies a percentage discount to the fee subtotal', () => {
      const lines = computeDiscountLines(20000, [
        { id: 'd1', type: 'PERCENT', value: 20, reason: 'Merit scholarship' },
      ]);
      expect(lines).toEqual([
        { discountId: 'd1', description: 'Discount — Merit scholarship', amountMinor: -4000 },
      ]);
    });

    it('applies sequential discounts against the running subtotal', () => {
      const lines = computeDiscountLines(10000, [
        { id: 'd1', type: 'PERCENT', value: 50, reason: 'First' },
        { id: 'd2', type: 'PERCENT', value: 50, reason: 'Second' },
      ]);
      // 50% of 10000 = 5000, then 50% of the remaining 5000 = 2500.
      expect(lines.map((l) => l.amountMinor)).toEqual([-5000, -2500]);
    });

    it('caps a fixed discount at the remaining subtotal (never below zero)', () => {
      const lines = computeDiscountLines(10000, [
        { id: 'd1', type: 'FIXED', value: 15000, reason: 'Full waiver' },
      ]);
      expect(lines.map((l) => l.amountMinor)).toEqual([-10000]);
    });

    it('stops once the running subtotal reaches zero', () => {
      const lines = computeDiscountLines(5000, [
        { id: 'd1', type: 'FIXED', value: 5000, reason: 'Waiver' },
        { id: 'd2', type: 'PERCENT', value: 10, reason: 'Extra' },
      ]);
      expect(lines).toHaveLength(1);
    });

    it('rounds half-up', () => {
      const lines = computeDiscountLines(999, [
        { id: 'd1', type: 'PERCENT', value: 50, reason: 'Half' },
      ]);
      // 50% of 999 = 499.5 -> 500 (half-up).
      expect(lines[0]?.amountMinor).toBe(-500);
    });
  });

  describe('computeLateFine', () => {
    const rule = { id: 'r1', type: 'PER_DAY' as const, value: 500, graceDays: 0, maxMinor: null };

    it('is zero on the due date itself', () => {
      expect(computeLateFine(20000, '2026-11-15', '2026-11-15', rule).amountMinor).toBe(0);
    });

    it('charges per day past the due date', () => {
      const result = computeLateFine(20000, '2026-11-15', '2026-11-19', rule);
      expect(result).toEqual({ amountMinor: 2000, daysPastDue: 4, daysChargeable: 4 });
    });

    it('respects grace days', () => {
      const grace = { ...rule, graceDays: 3 };
      expect(computeLateFine(20000, '2026-11-15', '2026-11-17', grace).amountMinor).toBe(0);
      expect(computeLateFine(20000, '2026-11-15', '2026-11-19', grace).amountMinor).toBe(500);
    });

    it('computes PERCENT on the subtotal (fees − discounts)', () => {
      const percent = { id: 'r2', type: 'PERCENT' as const, value: 10, graceDays: 0, maxMinor: null };
      expect(computeLateFine(20000, '2026-11-15', '2026-11-16', percent).amountMinor).toBe(2000);
    });

    it('charges FIXED once, regardless of days', () => {
      const fixed = { id: 'r3', type: 'FIXED' as const, value: 1500, graceDays: 0, maxMinor: null };
      expect(computeLateFine(20000, '2026-11-15', '2026-11-25', fixed).amountMinor).toBe(1500);
    });

    it('caps the fine at maxMinor', () => {
      const capped = { ...rule, maxMinor: 3000 };
      expect(computeLateFine(20000, '2026-11-15', '2026-11-25', capped).amountMinor).toBe(3000);
    });

    it('is zero without a rule', () => {
      expect(computeLateFine(20000, '2026-11-15', '2026-11-25', null).amountMinor).toBe(0);
    });
  });

  describe('deriveInvoiceStatus', () => {
    it('derives OVERDUE past the due date with an outstanding balance', () => {
      expect(deriveInvoiceStatus('ISSUED', '2026-11-15', 5000, '2026-11-16')).toBe('OVERDUE');
      expect(deriveInvoiceStatus('PARTIALLY_PAID', '2026-11-15', 5000, '2026-11-16')).toBe('OVERDUE');
    });

    it('does not mark a fully-paid invoice overdue', () => {
      expect(deriveInvoiceStatus('ISSUED', '2026-11-15', 0, '2026-11-16')).toBe('ISSUED');
    });

    it('is not overdue on the due date itself', () => {
      expect(deriveInvoiceStatus('ISSUED', '2026-11-15', 5000, '2026-11-15')).toBe('ISSUED');
    });

    it('passes PAID and VOID through unchanged', () => {
      expect(deriveInvoiceStatus('PAID', '2026-11-15', 0, '2026-12-01')).toBe('PAID');
      expect(deriveInvoiceStatus('VOID', '2026-11-15', 5000, '2026-12-01')).toBe('VOID');
    });
  });

  describe('balances', () => {
    it('sums only POSTED payments', () => {
      expect(
        sumPostedPayments([
          { amountMinor: 5000, status: 'POSTED' },
          { amountMinor: 3000, status: 'VOID' },
          { amountMinor: 2000, status: 'POSTED' },
        ]),
      ).toBe(7000);
    });

    it('derives the outstanding balance, never below zero', () => {
      expect(outstandingBalance(15000, 6000)).toBe(9000);
      expect(outstandingBalance(15000, 15000)).toBe(0);
      expect(outstandingBalance(15000, 16000)).toBe(0);
    });

    it('derives the stored status from the balance', () => {
      expect(storedStatusAfterPayment(15000, 0)).toBe('ISSUED');
      expect(storedStatusAfterPayment(15000, 6000)).toBe('PARTIALLY_PAID');
      expect(storedStatusAfterPayment(15000, 15000)).toBe('PAID');
    });
  });

  describe('date helpers', () => {
    it('adds days across month boundaries', () => {
      expect(addDays('2026-12-01', 14)).toBe('2026-12-15');
      expect(addDays('2026-12-25', 10)).toBe('2027-01-04');
    });

    it('labels periods as YYYY-MM', () => {
      expect(periodLabelForDate(new Date('2026-12-08T00:00:00.000Z'))).toBe('2026-12');
    });

    it('rejects impossible dates', () => {
      expect(() => parseDateString('2026-02-30')).toThrow('Invalid date');
      expect(() => parseDateString('not-a-date')).toThrow('Invalid date');
    });
  });
});

describe('FeesService (mocked Prisma)', () => {
  let service: FeesService;

  interface MockPrisma {
    feeStructure: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock };
    feeComponent: { deleteMany: jest.Mock; createMany: jest.Mock };
    discount: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock; count: jest.Mock };
    lateFineRule: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock; updateMany: jest.Mock };
    invoice: { findFirst: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock; count: jest.Mock };
    invoiceItem: { findMany: jest.Mock; create: jest.Mock; update: jest.Mock; delete: jest.Mock };
    payment: { findUnique: jest.Mock; findMany: jest.Mock; create: jest.Mock; update: jest.Mock; count: jest.Mock };
    receipt: { findMany: jest.Mock; findUnique: jest.Mock; create: jest.Mock; update: jest.Mock };
    academicYear: { findFirst: jest.Mock; findUnique: jest.Mock; findUniqueOrThrow: jest.Mock };
    class: { findFirst: jest.Mock; findMany: jest.Mock };
    enrollment: { findMany: jest.Mock };
    student: { findFirst: jest.Mock };
    guardian: { findFirst: jest.Mock };
    studentGuardian: { findMany: jest.Mock };
    fileObject: { create: jest.Mock; findUnique: jest.Mock };
    $transaction: jest.Mock;
    $executeRaw: jest.Mock;
  }

  let prisma: MockPrisma;
  let audit: { write: jest.Mock };
  let students: { currentAcademicYear: jest.Mock; teacherClassIds: jest.Mock };
  let settings: { getFull: jest.Mock };
  let receipts: { generate: jest.Mock; store: jest.Mock; readFile: jest.Mock };

  const admin = {
    id: 'admin-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN' as const,
    firstName: 'Super',
    lastName: 'Admin',
  };
  const year = {
    id: 'year-1',
    name: '2026-27',
    startDate: new Date('2026-08-01'),
    endDate: new Date('2027-06-30'),
    isCurrent: true,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: null,
  };
  const settingsRow = {
    id: 'settings-1',
    schoolName: '[School Name]',
    currency: 'USD',
    dateFormat: 'DD/MM/YYYY',
    timezone: 'Asia/Riyadh',
    receiptFooter: null,
    invoiceDueDays: 14,
    createdAt: new Date(),
    updatedAt: new Date(),
    updatedById: null,
    academicYearId: 'year-1',
    gradingScaleId: null,
    logoFileId: null,
  };

  function invoiceFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: 'inv-1',
      invoiceNo: 'INV-2026-0001',
      enrollmentId: 'enr-1',
      enrollment: {
        id: 'enr-1',
        academicYearId: 'year-1',
        studentId: 'stu-1',
        classId: 'cls-1',
        student: { id: 'stu-1', admissionNo: 'ADM-2026-0001', firstName: 'Ayesha', lastName: 'Khan' },
        class: { id: 'cls-1', name: 'Grade 1', level: 1 },
        section: { id: 'sec-1', name: 'A' },
      },
      feeStructureId: 'fs-1',
      feeStructure: { id: 'fs-1', name: 'Grade 1 fees' },
      periodLabel: '2026-12',
      issueDate: new Date('2026-12-01'),
      dueDate: new Date('2026-12-15'),
      status: 'ISSUED',
      totalMinor: 15000,
      currency: 'USD',
      voidReason: null,
      voidedAt: null,
      deletedAt: null,
      items: [{ id: 'it-1', description: 'Tuition', amountMinor: 15000, sourceType: 'FEE', sourceId: 'c-1' }],
      payments: [],
      createdAt: new Date(),
      updatedAt: new Date(),
      createdById: 'admin-1',
      ...overrides,
    };
  }

  beforeEach(async () => {
    const tx = {
      $executeRaw: jest.fn(),
      feeStructure: { findFirst: jest.fn(), create: jest.fn() },
      feeComponent: { deleteMany: jest.fn(), createMany: jest.fn() },
      lateFineRule: { findFirst: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
      invoice: { findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
      invoiceItem: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
      payment: { create: jest.fn() },
      receipt: { findMany: jest.fn(), create: jest.fn() },
      academicYear: { findUniqueOrThrow: jest.fn() },
    };
    prisma = {
      feeStructure: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
      feeComponent: { deleteMany: jest.fn(), createMany: jest.fn() },
      discount: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
      lateFineRule: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
      invoice: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
      invoiceItem: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
      payment: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
      receipt: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
      academicYear: { findFirst: jest.fn(), findUnique: jest.fn(), findUniqueOrThrow: jest.fn() },
      class: { findFirst: jest.fn(), findMany: jest.fn() },
      enrollment: { findMany: jest.fn() },
      student: { findFirst: jest.fn() },
      guardian: { findFirst: jest.fn() },
      studentGuardian: { findMany: jest.fn() },
      fileObject: { create: jest.fn(), findUnique: jest.fn() },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
      $executeRaw: jest.fn(),
    };
    audit = { write: jest.fn() };
    students = { currentAcademicYear: jest.fn().mockResolvedValue(year), teacherClassIds: jest.fn().mockResolvedValue([]) };
    settings = { getFull: jest.fn().mockResolvedValue(settingsRow) };
    receipts = { generate: jest.fn(), store: jest.fn(), readFile: jest.fn() };
    // Module 8 — the generation hook attaches pending inventory charges;
    // no test here exercises it, so the mock returns "nothing attached".
    const inventory = {
      attachPendingChargesInTx: jest.fn().mockResolvedValue({ attachedCount: 0, attachedMinor: 0 }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FeesService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: StudentsService, useValue: students },
        { provide: SettingsService, useValue: settings },
        { provide: ReceiptPdfService, useValue: receipts },
        { provide: InventoryService, useValue: inventory },
      ],
    }).compile();
    service = module.get<FeesService>(FeesService);
  });

  it('rejects a percentage discount above 100', async () => {
    await expect(
      service.createDiscount(admin, {
        studentId: 'stu-1',
        type: 'PERCENT',
        value: 101,
        reason: 'Too much',
        validFrom: '2026-08-01',
        validTo: '2027-06-30',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a percentage fine above 100', async () => {
    await expect(
      service.createLateFineRule(admin, { type: 'PERCENT', value: 101, graceDays: 0 }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a discount with validFrom after validTo', async () => {
    await expect(
      service.createDiscount(admin, {
        studentId: 'stu-1',
        type: 'FIXED',
        value: 5000,
        reason: 'Bad dates',
        validFrom: '2027-01-01',
        validTo: '2026-12-31',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a second fee structure for the same class and year', async () => {
    prisma.class.findFirst.mockResolvedValue({ id: 'cls-1', name: 'Grade 1' });
    // The transaction callback sees the existing structure.
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) =>
      fn({
        $executeRaw: jest.fn(),
        feeStructure: { findFirst: jest.fn().mockResolvedValue({ id: 'fs-old' }) },
      }),
    );
    await expect(
      service.createStructure(admin, {
        classId: 'cls-1',
        name: 'Duplicate',
        components: [{ name: 'Tuition', amountMinor: 10000 }],
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects invoice generation with a future issue date', async () => {
    await expect(
      service.generateInvoices(admin, { period: '2027-01', issueDate: '2999-01-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a payment that exceeds the outstanding balance', async () => {
    prisma.invoice.findFirst.mockResolvedValue(invoiceFixture());
    // No active late-fine rule inside the transaction.
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) =>
      fn({
        $executeRaw: jest.fn(),
        lateFineRule: { findFirst: jest.fn().mockResolvedValue(null) },
      }),
    );
    await expect(
      service.recordPayment(admin, { invoiceId: 'inv-1', amountMinor: 16000, method: 'CASH' }),
    ).rejects.toThrow('exceeds the outstanding balance');
  });

  it('rejects a payment on a void invoice', async () => {
    prisma.invoice.findFirst.mockResolvedValue(invoiceFixture({ status: 'VOID' }));
    await expect(
      service.recordPayment(admin, { invoiceId: 'inv-1', amountMinor: 1000, method: 'CASH' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('replays an idempotency key instead of recording a second payment', async () => {
    const existing = {
      id: 'pay-1',
      invoiceId: 'inv-1',
      invoice: { invoiceNo: 'INV-2026-0001', enrollment: { student: { id: 'stu-1' } } },
      amountMinor: 6000,
      method: 'CASH',
      reference: null,
      paidAt: new Date('2026-12-02'),
      receivedBy: { firstName: 'Super', lastName: 'Admin' },
      receivedById: 'admin-1',
      status: 'POSTED',
      voidReason: null,
      receipt: { id: 'rct-1', receiptNo: 'RCT-2026-0001' },
      createdAt: new Date(),
      updatedAt: new Date(),
      createdById: 'admin-1',
    };
    prisma.payment.findUnique.mockResolvedValue(existing);
    const result = await service.recordPayment(
      admin,
      { invoiceId: 'inv-1', amountMinor: 6000, method: 'CASH' },
      'key-123',
    );
    expect(result.id).toBe('pay-1');
    expect(result.receipt?.receiptNo).toBe('RCT-2026-0001');
    expect(prisma.invoice.findFirst).not.toHaveBeenCalled();
  });

  it('rejects voiding an already-void payment', async () => {
    prisma.payment.findUnique.mockResolvedValue({ id: 'pay-1', status: 'VOID' });
    await expect(service.voidPayment(admin, 'pay-1', { reason: 'Again' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects deleting the active late-fine rule', async () => {
    prisma.lateFineRule.findFirst.mockResolvedValue({ id: 'r1', isActive: true });
    await expect(service.deleteLateFineRule(admin, 'r1')).rejects.toBeInstanceOf(BadRequestException);
  });
});
