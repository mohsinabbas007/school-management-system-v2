/**
 * Unit tests for Module 7 — Expenses (service rules, mocked Prisma).
 *
 * Pure report maths and status transitions are tested directly in
 * expenses.reports.spec.ts; full flows against a real database live in
 * test/expenses.e2e-spec.ts.
 */
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { ExpensesService } from './expenses.service';

describe('ExpensesService (mocked Prisma)', () => {
  let service: ExpensesService;
  let prisma: any;
  let audit: any;
  let settings: any;

  const admin = {
    id: 'admin-1',
    email: 'admin@school.local',
    role: 'ADMIN' as const,
    firstName: 'School',
    lastName: 'Admin',
  };
  const superAdmin = { ...admin, id: 'super-1', role: 'SUPER_ADMIN' as const };
  const accountant = { ...admin, id: 'acc-1', email: 'acc@school.local', role: 'ACCOUNTANT' as const };
  const teacher = { ...admin, id: 't-1', email: 't@school.local', role: 'TEACHER' as const };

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

  const category = {
    id: 'cat-1',
    name: 'Utilities',
    description: null,
    isActive: true,
    createdAt: new Date('2026-08-01'),
    updatedAt: new Date('2026-08-01'),
    createdById: 'admin-1',
  };
  const vendor = {
    id: 'ven-1',
    name: 'City Power & Water Co.',
    contact: null,
    phone: null,
    email: null,
    address: null,
    bankDetails: null,
    isActive: true,
    createdAt: new Date('2026-08-01'),
    updatedAt: new Date('2026-08-01'),
    createdById: 'admin-1',
  };

  function expenseFixture(overrides: Record<string, unknown> = {}) {
    return {
      id: 'exp-1',
      categoryId: 'cat-1',
      category,
      vendorId: 'ven-1',
      vendor,
      amountMinor: 45000,
      expenseDate: new Date('2026-12-05'),
      description: 'December electricity bill',
      paymentMethod: 'BANK',
      status: 'PENDING',
      receiptFileId: null,
      receiptFile: null,
      approvedById: null,
      approvedBy: null,
      approvedAt: null,
      rejectReason: null,
      paidAt: null,
      paidById: null,
      paidBy: null,
      voidReason: null,
      voidedAt: null,
      createdAt: new Date('2026-12-05'),
      updatedAt: new Date('2026-12-05'),
      createdById: 'acc-1',
      ...overrides,
    };
  }

  beforeEach(async () => {
    prisma = {
      expenseCategory: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      vendor: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
      expense: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
        groupBy: jest.fn(),
        aggregate: jest.fn(),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      fileObject: { create: jest.fn() },
      $transaction: jest.fn((fn: (t: unknown) => unknown) =>
        fn({
          fileObject: { create: jest.fn().mockResolvedValue({ id: 'file-1' }) },
          expense: { update: jest.fn() },
        }),
      ),
    };
    audit = { write: jest.fn() };
    settings = { getFull: jest.fn().mockResolvedValue(settingsRow) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExpensesService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: audit },
        { provide: SettingsService, useValue: settings },
        { provide: ConfigService, useValue: { get: jest.fn((_key: string, fallback: unknown) => fallback) } },
      ],
    }).compile();
    service = module.get<ExpensesService>(ExpensesService);
  });

  describe('createExpense', () => {
    it('lets the accountant record a PENDING expense', async () => {
      prisma.expenseCategory.findUnique.mockResolvedValue(category);
      prisma.vendor.findUnique.mockResolvedValue(vendor);
      const created = expenseFixture();
      prisma.expense.create.mockResolvedValue(created);
      const result = await service.createExpense(accountant, {
        categoryId: 'cat-1',
        vendorId: 'ven-1',
        amountMinor: 45000,
        expenseDate: '2026-12-05',
        description: 'December electricity bill',
        paymentMethod: 'BANK',
      });
      expect(result.status).toBe('PENDING');
      expect(result.categoryName).toBe('Utilities');
      expect(prisma.expense.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'PENDING' }) }),
      );
      expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ action: 'EXPENSE_CREATED' }));
    });

    it('rejects creation by Admin (approve-only) and Teacher (no access)', async () => {
      await expect(
        service.createExpense(admin, {
          categoryId: 'cat-1',
          amountMinor: 1000,
          expenseDate: '2026-12-05',
          description: 'Test',
          paymentMethod: 'CASH',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.createExpense(teacher, {
          categoryId: 'cat-1',
          amountMinor: 1000,
          expenseDate: '2026-12-05',
          description: 'Test',
          paymentMethod: 'CASH',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects an unknown category (404) and an inactive category (400)', async () => {
      prisma.expenseCategory.findUnique.mockResolvedValue(null);
      await expect(
        service.createExpense(accountant, {
          categoryId: 'cat-missing',
          amountMinor: 1000,
          expenseDate: '2026-12-05',
          description: 'Test',
          paymentMethod: 'CASH',
        }),
      ).rejects.toThrow('Expense category not found');
      prisma.expenseCategory.findUnique.mockResolvedValue({ ...category, isActive: false });
      await expect(
        service.createExpense(accountant, {
          categoryId: 'cat-1',
          amountMinor: 1000,
          expenseDate: '2026-12-05',
          description: 'Test',
          paymentMethod: 'CASH',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a future expense date', async () => {
      prisma.expenseCategory.findUnique.mockResolvedValue(category);
      await expect(
        service.createExpense(accountant, {
          categoryId: 'cat-1',
          amountMinor: 1000,
          expenseDate: '2999-01-01',
          description: 'Test',
          paymentMethod: 'CASH',
        }),
      ).rejects.toThrow('cannot be in the future');
    });
  });

  describe('approval workflow', () => {
    it('lets Admin approve a pending expense, but not the Accountant', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture());
      const approved = expenseFixture({ status: 'APPROVED', approvedById: 'admin-1', approvedAt: new Date() });
      prisma.expense.update.mockResolvedValue(approved);
      const result = await service.approveExpense(admin, 'exp-1', {});
      expect(result.status).toBe('APPROVED');
      await expect(service.approveExpense(accountant, 'exp-1', {})).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('rejects approving an already-approved expense', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture({ status: 'APPROVED' }));
      await expect(service.approveExpense(admin, 'exp-1', {})).rejects.toThrow(
        'Only a pending expense can be approved',
      );
    });

    it('lets Admin reject a pending expense with a reason', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture());
      prisma.expense.update.mockResolvedValue(
        expenseFixture({ status: 'REJECTED', rejectReason: 'Not in budget' }),
      );
      const result = await service.rejectExpense(admin, 'exp-1', { reason: 'Not in budget' });
      expect(result.status).toBe('REJECTED');
      expect(result.rejectReason).toBe('Not in budget');
    });

    it('marks an approved expense paid (Accountant), but not a pending one', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture({ status: 'APPROVED' }));
      prisma.expense.update.mockResolvedValue(
        expenseFixture({ status: 'PAID', paidAt: new Date('2026-12-06'), paidById: 'acc-1' }),
      );
      const result = await service.markExpensePaid(accountant, 'exp-1', { paidAt: '2026-12-06' });
      expect(result.status).toBe('PAID');
      prisma.expense.findUnique.mockResolvedValue(expenseFixture({ status: 'PENDING' }));
      await expect(service.markExpensePaid(accountant, 'exp-1', {})).rejects.toThrow(
        'Only an approved expense can be marked paid',
      );
    });

    it('voids from any non-void status and refuses to void twice', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture({ status: 'PAID' }));
      prisma.expense.update.mockResolvedValue(
        expenseFixture({ status: 'VOID', voidReason: 'Duplicate entry', voidedAt: new Date() }),
      );
      const result = await service.voidExpense(superAdmin, 'exp-1', { reason: 'Duplicate entry' });
      expect(result.status).toBe('VOID');
      expect(result.voidReason).toBe('Duplicate entry');
      prisma.expense.findUnique.mockResolvedValue(expenseFixture({ status: 'VOID' }));
      await expect(service.voidExpense(superAdmin, 'exp-1', { reason: 'Again' })).rejects.toThrow(
        'already void',
      );
    });

    it('refuses to edit a non-pending expense', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture({ status: 'APPROVED' }));
      await expect(
        service.updateExpense(accountant, 'exp-1', { amountMinor: 1000 }),
      ).rejects.toThrow('Only a pending expense can be edited');
    });

    it('keeps teachers out of the expense list (403)', async () => {
      await expect(service.listExpenses(teacher, {})).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('categories and vendors', () => {
    it('rejects a duplicate category name', async () => {
      prisma.expenseCategory.findUnique.mockResolvedValue(category);
      await expect(
        service.createCategory(admin, { name: 'Utilities' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('blocks deactivating a category that still has expenses', async () => {
      prisma.expenseCategory.findUnique.mockResolvedValue(category);
      prisma.expense.count.mockResolvedValue(3);
      await expect(service.deactivateCategory(admin, 'cat-1')).rejects.toThrow(
        'cannot be deactivated while expenses reference it',
      );
    });

    it('blocks deactivating a vendor that still has expenses', async () => {
      prisma.vendor.findUnique.mockResolvedValue(vendor);
      prisma.expense.count.mockResolvedValue(1);
      await expect(service.deactivateVendor(admin, 'ven-1')).rejects.toThrow(
        'cannot be deactivated while expenses reference it',
      );
    });
  });

  describe('receipts', () => {
    const file = {
      originalname: 'receipt.pdf',
      mimetype: 'application/pdf',
      size: 1024,
      buffer: Buffer.from('%PDF-1.4'),
    } as Express.Multer.File;

    it('refuses a receipt on a void expense', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture({ status: 'VOID' }));
      await expect(service.uploadReceipt(accountant, 'exp-1', file)).rejects.toThrow(
        'Cannot attach a receipt to a void expense',
      );
    });

    it('refuses a disallowed file type', async () => {
      prisma.expense.findUnique.mockResolvedValue(expenseFixture());
      const bad = { ...file, mimetype: 'application/x-msdownload', originalname: 'evil.exe' };
      await expect(service.uploadReceipt(accountant, 'exp-1', bad)).rejects.toThrow(
        'File type application/x-msdownload is not allowed',
      );
    });

    it('removing a receipt only unlinks it — the FileObject row is never deleted', async () => {
      const withReceipt = expenseFixture({
        receiptFileId: 'file-1',
        receiptFile: { id: 'file-1', originalName: 'receipt.pdf', mimeType: 'application/pdf', sizeBytes: 1024 },
      });
      prisma.expense.findUnique.mockResolvedValue(withReceipt);
      prisma.expense.update.mockResolvedValue(expenseFixture());
      const result = await service.deleteReceipt(accountant, 'exp-1');
      expect(result.receiptFileId).toBeNull();
      expect(prisma.expense.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { receiptFileId: null } }),
      );
      // No fileObject.delete anywhere in this module.
      expect(prisma.fileObject.delete).toBeUndefined();
      expect(audit.write).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'EXPENSE_RECEIPT_REMOVED' }),
      );
    });
  });
});
