/**
 * Expenses service (Module 7): categories, vendors, expenses with an
 * approval workflow, receipt uploads, and monthly/yearly reports.
 *
 * Money rules (architecture §5, §8):
 * - Money is integer minor units throughout.
 * - Category/vendor/method totals are DERIVED from expense rows on every
 *   read, never stored.
 * - Reports count APPROVED + PAID expenses only (money committed/spent);
 *   PENDING / REJECTED / VOID rows are excluded from every total.
 * - Financial records are never hard-deleted: expenses are voided (status
 *   VOID, history kept), categories/vendors are deactivated, receipt
 *   files are never removed from disk — and every create/update/decision
 *   is audit-logged (after commit).
 *
 * Access (architecture §12 permission matrix, "Expenses - create, approve"):
 * - SUPER_ADMIN: full access.
 * - ADMIN: approve / reject only (plus view, reports, void, categories/vendors).
 * - ACCOUNTANT: create and record (create, edit while pending, mark paid,
 *   receipts) plus view, reports, void, categories/vendors.
 * - TEACHER / STUDENT / PARENT: no access (403 on every expenses route).
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveUploadsDir } from '../../common/uploads-dir';
import type { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  EXPENSE_APPROVERS,
  EXPENSE_RECORDERS,
  EXPENSE_STAFF,
  REPORTABLE_EXPENSE_STATUSES,
  type ExpenseMonthlyReport,
  type ExpenseYearlyReport,
  type Paginated,
  type PublicExpense,
  type PublicExpenseCategory,
  type PublicVendor,
} from '@sms/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { parseDateString, toDateString, todayInTimezone } from '../fees/fees.money';
import { SettingsService } from '../settings/settings.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  aggregateMonthly,
  aggregateYearly,
  monthRange,
  transitionError,
  yearRange,
  type ReportExpenseRow,
} from './expenses.reports';
import type {
  ApproveExpenseDto,
  CreateExpenseCategoryDto,
  CreateExpenseDto,
  CreateVendorDto,
  ExpenseExportQueryDto,
  ExpenseQueryDto,
  ExpenseReportExportQueryDto,
  MarkExpensePaidDto,
  MonthlyExpenseReportQueryDto,
  RejectExpenseDto,
  UpdateExpenseCategoryDto,
  UpdateExpenseDto,
  UpdateVendorDto,
  VoidExpenseDto,
  YearlyExpenseReportQueryDto,
} from './dto/expenses.dto';

/** MIME types accepted for expense receipts (same set as student documents). */
export const ALLOWED_RECEIPT_MIME_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

type ExpenseWithRelations = Prisma.ExpenseGetPayload<{
  include: {
    category: true;
    vendor: true;
    receiptFile: true;
    approvedBy: true;
    paidBy: true;
  };
}>;

const EXPENSE_INCLUDE = {
  category: true,
  vendor: true,
  receiptFile: true,
  approvedBy: true,
  paidBy: true,
} satisfies Prisma.ExpenseInclude;

export interface DownloadableFile {
  filePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

@Injectable()
export class ExpensesService {
  private readonly logger = new Logger(ExpensesService.name);
  private readonly uploadsDir: string;
  private readonly maxFileBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
    const maxMb = config.get<number>('UPLOADS_MAX_FILE_MB', 10);
    this.maxFileBytes = maxMb * 1024 * 1024;
  }

  // ── Shared helpers ──────────────────────────────────────────────────────

  private assertExpenseStaff(actor: AuthenticatedUser): void {
    if (!EXPENSE_STAFF.includes(actor.role)) {
      throw new ForbiddenException('Expenses are only visible to Super Admin, Admin and Accountant');
    }
  }

  private assertRecorder(actor: AuthenticatedUser): void {
    if (!EXPENSE_RECORDERS.includes(actor.role)) {
      throw new ForbiddenException('Only Super Admin and Accountant record expenses');
    }
  }

  private assertApprover(actor: AuthenticatedUser): void {
    if (!EXPENSE_APPROVERS.includes(actor.role)) {
      throw new ForbiddenException('Only Super Admin and Admin approve or reject expenses');
    }
  }

  private personName(user: { firstName: string; lastName: string } | null): string | null {
    return user ? `${user.firstName} ${user.lastName}` : null;
  }

  /** Bulk-resolve user ids to display names (for createdBy, which has no Prisma relation). */
  private async userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
    if (unique.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(users.map((u) => [u.id, `${u.firstName} ${u.lastName}`]));
  }

  private toPublicExpense(row: ExpenseWithRelations, names: Map<string, string>): PublicExpense {
    return {
      id: row.id,
      categoryId: row.categoryId,
      categoryName: row.category.name,
      vendorId: row.vendorId,
      vendorName: row.vendor?.name ?? null,
      amountMinor: row.amountMinor,
      expenseDate: toDateString(row.expenseDate),
      description: row.description,
      paymentMethod: row.paymentMethod,
      status: row.status,
      receiptFileId: row.receiptFileId,
      receiptFileName: row.receiptFile?.originalName ?? null,
      approvedByName: this.personName(row.approvedBy),
      approvedAt: row.approvedAt?.toISOString() ?? null,
      rejectReason: row.rejectReason,
      paidAt: row.paidAt?.toISOString() ?? null,
      paidByName: this.personName(row.paidBy),
      voidReason: row.voidReason,
      voidedAt: row.voidedAt?.toISOString() ?? null,
      createdByName: row.createdById ? (names.get(row.createdById) ?? null) : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async requireCategory(id: string) {
    const category = await this.prisma.expenseCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Expense category not found');
    return category;
  }

  private async requireVendor(id: string) {
    const vendor = await this.prisma.vendor.findUnique({ where: { id } });
    if (!vendor) throw new NotFoundException('Vendor not found');
    return vendor;
  }

  private async requireExpense(id: string): Promise<ExpenseWithRelations> {
    const expense = await this.prisma.expense.findUnique({
      where: { id },
      include: EXPENSE_INCLUDE,
    });
    if (!expense) throw new NotFoundException('Expense not found');
    return expense;
  }

  private async todayInSchoolTimezone(): Promise<string> {
    const settings = await this.settings.getFull();
    return todayInTimezone(settings.timezone);
  }

  /** An expense date must be a real date and not in the future. */
  private parseExpenseDate(value: string): Date {
    let date: Date;
    try {
      date = parseDateString(value);
    } catch {
      throw new BadRequestException(`Invalid date: ${value}`);
    }
    return date;
  }

  private async assertNotFuture(date: Date): Promise<void> {
    const today = await this.todayInSchoolTimezone();
    if (toDateString(date) > today) {
      throw new BadRequestException('Expense date cannot be in the future');
    }
  }

  private validateReceiptFile(file: Express.Multer.File): void {
    if (!file) throw new BadRequestException('No file was uploaded');
    if (file.size > this.maxFileBytes) {
      throw new BadRequestException(
        `File is too large (max ${this.maxFileBytes / (1024 * 1024)} MB)`,
      );
    }
    if (!ALLOWED_RECEIPT_MIME_TYPES[file.mimetype]) {
      throw new BadRequestException(`File type ${file.mimetype} is not allowed`);
    }
  }

  // ── Categories ──────────────────────────────────────────────────────────

  async createCategory(
    actor: AuthenticatedUser,
    dto: CreateExpenseCategoryDto,
  ): Promise<PublicExpenseCategory> {
    this.assertExpenseStaff(actor);
    const existing = await this.prisma.expenseCategory.findUnique({ where: { name: dto.name.trim() } });
    if (existing) throw new ConflictException(`A category named "${dto.name.trim()}" already exists`);
    const created = await this.prisma.expenseCategory.create({
      data: {
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        createdById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXPENSE_CATEGORY_CREATED',
      entityType: 'ExpenseCategory',
      entityId: created.id,
      after: { name: created.name },
    });
    return this.toPublicCategory(created, 0, 0);
  }

  async listCategories(actor: AuthenticatedUser): Promise<PublicExpenseCategory[]> {
    this.assertExpenseStaff(actor);
    const categories = await this.prisma.expenseCategory.findMany({ orderBy: { name: 'asc' } });
    const totals = await this.prisma.expense.groupBy({
      by: ['categoryId'],
      where: { status: { in: [...REPORTABLE_EXPENSE_STATUSES] } },
      _sum: { amountMinor: true },
      _count: true,
    });
    const byCategory = new Map(totals.map((t) => [t.categoryId, t]));
    return categories.map((c) => {
      const t = byCategory.get(c.id);
      return this.toPublicCategory(c, t?._count ?? 0, t?._sum.amountMinor ?? 0);
    });
  }

  async getCategory(actor: AuthenticatedUser, id: string): Promise<PublicExpenseCategory> {
    this.assertExpenseStaff(actor);
    const category = await this.requireCategory(id);
    const agg = await this.prisma.expense.aggregate({
      where: { categoryId: id, status: { in: [...REPORTABLE_EXPENSE_STATUSES] } },
      _sum: { amountMinor: true },
      _count: true,
    });
    return this.toPublicCategory(category, agg._count, agg._sum.amountMinor ?? 0);
  }

  async updateCategory(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateExpenseCategoryDto,
  ): Promise<PublicExpenseCategory> {
    this.assertExpenseStaff(actor);
    const category = await this.requireCategory(id);
    if (dto.name !== undefined && dto.name.trim() !== category.name) {
      const clash = await this.prisma.expenseCategory.findUnique({ where: { name: dto.name.trim() } });
      if (clash) throw new ConflictException(`A category named "${dto.name.trim()}" already exists`);
    }
    if (dto.isActive === false) {
      const inUse = await this.prisma.expense.count({ where: { categoryId: id } });
      if (inUse > 0) {
        throw new BadRequestException(
          'This category cannot be deactivated while expenses reference it',
        );
      }
    }
    const updated = await this.prisma.expenseCategory.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        description: dto.description === undefined ? undefined : (dto.description?.trim() || null),
        isActive: dto.isActive,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXPENSE_CATEGORY_UPDATED',
      entityType: 'ExpenseCategory',
      entityId: id,
      before: { name: category.name, isActive: category.isActive },
      after: { name: updated.name, isActive: updated.isActive },
    });
    return this.getCategory(actor, id);
  }

  async deactivateCategory(actor: AuthenticatedUser, id: string): Promise<PublicExpenseCategory> {
    this.assertExpenseStaff(actor);
    const category = await this.requireCategory(id);
    if (!category.isActive) throw new BadRequestException('This category is already inactive');
    const inUse = await this.prisma.expense.count({ where: { categoryId: id } });
    if (inUse > 0) {
      throw new BadRequestException(
        'This category cannot be deactivated while expenses reference it',
      );
    }
    await this.prisma.expenseCategory.update({ where: { id }, data: { isActive: false } });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXPENSE_CATEGORY_DEACTIVATED',
      entityType: 'ExpenseCategory',
      entityId: id,
      after: { name: category.name },
    });
    return this.getCategory(actor, id);
  }

  private toPublicCategory(
    row: { id: string; name: string; description: string | null; isActive: boolean; createdAt: Date; updatedAt: Date },
    expenseCount: number,
    totalMinor: number,
  ): PublicExpenseCategory {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      isActive: row.isActive,
      expenseCount,
      totalMinor,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  // ── Vendors ─────────────────────────────────────────────────────────────

  async createVendor(actor: AuthenticatedUser, dto: CreateVendorDto): Promise<PublicVendor> {
    this.assertExpenseStaff(actor);
    const created = await this.prisma.vendor.create({
      data: {
        name: dto.name.trim(),
        contact: dto.contact?.trim() || null,
        phone: dto.phone?.trim() || null,
        email: dto.email?.trim() || null,
        address: dto.address?.trim() || null,
        bankDetails: dto.bankDetails?.trim() || null,
        createdById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'VENDOR_CREATED',
      entityType: 'Vendor',
      entityId: created.id,
      after: { name: created.name },
    });
    return this.toPublicVendor(created, 0, 0);
  }

  async listVendors(actor: AuthenticatedUser): Promise<PublicVendor[]> {
    this.assertExpenseStaff(actor);
    const vendors = await this.prisma.vendor.findMany({ orderBy: { name: 'asc' } });
    const totals = await this.prisma.expense.groupBy({
      by: ['vendorId'],
      where: { status: { in: [...REPORTABLE_EXPENSE_STATUSES] }, vendorId: { not: null } },
      _sum: { amountMinor: true },
      _count: true,
    });
    const byVendor = new Map(totals.map((t) => [t.vendorId as string, t]));
    return vendors.map((v) => {
      const t = byVendor.get(v.id);
      return this.toPublicVendor(v, t?._count ?? 0, t?._sum.amountMinor ?? 0);
    });
  }

  async getVendor(actor: AuthenticatedUser, id: string): Promise<PublicVendor> {
    this.assertExpenseStaff(actor);
    const vendor = await this.requireVendor(id);
    const agg = await this.prisma.expense.aggregate({
      where: { vendorId: id, status: { in: [...REPORTABLE_EXPENSE_STATUSES] } },
      _sum: { amountMinor: true },
      _count: true,
    });
    return this.toPublicVendor(vendor, agg._count, agg._sum.amountMinor ?? 0);
  }

  async updateVendor(actor: AuthenticatedUser, id: string, dto: UpdateVendorDto): Promise<PublicVendor> {
    this.assertExpenseStaff(actor);
    const vendor = await this.requireVendor(id);
    if (dto.isActive === false) {
      const inUse = await this.prisma.expense.count({ where: { vendorId: id } });
      if (inUse > 0) {
        throw new BadRequestException('This vendor cannot be deactivated while expenses reference it');
      }
    }
    const updated = await this.prisma.vendor.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        contact: dto.contact === undefined ? undefined : (dto.contact?.trim() || null),
        phone: dto.phone === undefined ? undefined : (dto.phone?.trim() || null),
        email: dto.email === undefined ? undefined : (dto.email?.trim() || null),
        address: dto.address === undefined ? undefined : (dto.address?.trim() || null),
        bankDetails: dto.bankDetails === undefined ? undefined : (dto.bankDetails?.trim() || null),
        isActive: dto.isActive,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'VENDOR_UPDATED',
      entityType: 'Vendor',
      entityId: id,
      before: { name: vendor.name, isActive: vendor.isActive },
      after: { name: updated.name, isActive: updated.isActive },
    });
    return this.getVendor(actor, id);
  }

  async deactivateVendor(actor: AuthenticatedUser, id: string): Promise<PublicVendor> {
    this.assertExpenseStaff(actor);
    const vendor = await this.requireVendor(id);
    if (!vendor.isActive) throw new BadRequestException('This vendor is already inactive');
    const inUse = await this.prisma.expense.count({ where: { vendorId: id } });
    if (inUse > 0) {
      throw new BadRequestException('This vendor cannot be deactivated while expenses reference it');
    }
    await this.prisma.vendor.update({ where: { id }, data: { isActive: false } });
    await this.audit.write({
      actorId: actor.id,
      action: 'VENDOR_DEACTIVATED',
      entityType: 'Vendor',
      entityId: id,
      after: { name: vendor.name },
    });
    return this.getVendor(actor, id);
  }

  private toPublicVendor(
    row: {
      id: string;
      name: string;
      contact: string | null;
      phone: string | null;
      email: string | null;
      address: string | null;
      isActive: boolean;
      createdAt: Date;
      updatedAt: Date;
    },
    expenseCount: number,
    totalMinor: number,
  ): PublicVendor {
    return {
      id: row.id,
      name: row.name,
      contact: row.contact,
      phone: row.phone,
      email: row.email,
      address: row.address,
      isActive: row.isActive,
      expenseCount,
      totalMinor,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  // ── Expenses ────────────────────────────────────────────────────────────

  async createExpense(actor: AuthenticatedUser, dto: CreateExpenseDto): Promise<PublicExpense> {
    this.assertRecorder(actor);
    const category = await this.requireCategory(dto.categoryId);
    if (!category.isActive) throw new BadRequestException('This category is inactive');
    let vendor: { id: string; isActive: boolean } | null = null;
    if (dto.vendorId) {
      vendor = await this.requireVendor(dto.vendorId);
      if (!vendor.isActive) throw new BadRequestException('This vendor is inactive');
    }
    const expenseDate = this.parseExpenseDate(dto.expenseDate);
    await this.assertNotFuture(expenseDate);
    const created = await this.prisma.expense.create({
      data: {
        categoryId: category.id,
        vendorId: vendor?.id ?? null,
        amountMinor: dto.amountMinor,
        expenseDate,
        description: dto.description.trim(),
        paymentMethod: dto.paymentMethod,
        status: 'PENDING',
        createdById: actor.id,
      },
      include: EXPENSE_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXPENSE_CREATED',
      entityType: 'Expense',
      entityId: created.id,
      after: {
        categoryId: created.categoryId,
        vendorId: created.vendorId,
        amountMinor: created.amountMinor,
        expenseDate: dto.expenseDate,
      },
    });
    const names = await this.userNames([created.createdById]);
    return this.toPublicExpense(created, names);
  }

  private expenseWhere(query: ExpenseQueryDto | ExpenseExportQueryDto): Prisma.ExpenseWhereInput {
    const where: Prisma.ExpenseWhereInput = {};
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.vendorId) where.vendorId = query.vendorId;
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.expenseDate = {};
      if (query.from) where.expenseDate.gte = this.parseExpenseDate(query.from);
      if (query.to) where.expenseDate.lte = this.parseExpenseDate(query.to);
    }
    return where;
  }

  async listExpenses(
    actor: AuthenticatedUser,
    query: ExpenseQueryDto,
  ): Promise<Paginated<PublicExpense> & { totals: { reportableTotalMinor: number; reportableCount: number; pendingTotalMinor: number; pendingCount: number } }> {
    this.assertExpenseStaff(actor);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = this.expenseWhere(query);
    const [rows, total] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        include: EXPENSE_INCLUDE,
        orderBy: { [query.sort ?? 'expenseDate']: query.order ?? 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.expense.count({ where }),
    ]);
    const names = await this.userNames(rows.map((r) => r.createdById));
    const aggregates = await this.prisma.expense.groupBy({
      by: ['status'],
      where,
      _sum: { amountMinor: true },
      _count: true,
    });
    let reportableTotalMinor = 0;
    let reportableCount = 0;
    let pendingTotalMinor = 0;
    let pendingCount = 0;
    for (const agg of aggregates) {
      if (agg.status === 'APPROVED' || agg.status === 'PAID') {
        reportableTotalMinor += agg._sum.amountMinor ?? 0;
        reportableCount += agg._count;
      }
      if (agg.status === 'PENDING') {
        pendingTotalMinor += agg._sum.amountMinor ?? 0;
        pendingCount += agg._count;
      }
    }
    return {
      data: rows.map((r) => this.toPublicExpense(r, names)),
      meta: { total, page, pageSize },
      totals: { reportableTotalMinor, reportableCount, pendingTotalMinor, pendingCount },
    };
  }

  async getExpense(actor: AuthenticatedUser, id: string): Promise<PublicExpense> {
    this.assertExpenseStaff(actor);
    const expense = await this.requireExpense(id);
    const names = await this.userNames([expense.createdById]);
    return this.toPublicExpense(expense, names);
  }

  async updateExpense(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateExpenseDto,
  ): Promise<PublicExpense> {
    this.assertRecorder(actor);
    const expense = await this.requireExpense(id);
    if (expense.status !== 'PENDING') {
      throw new BadRequestException(`Only a pending expense can be edited (current status: ${expense.status})`);
    }
    if (dto.categoryId !== undefined) {
      const category = await this.requireCategory(dto.categoryId);
      if (!category.isActive) throw new BadRequestException('This category is inactive');
    }
    if (dto.vendorId !== undefined && dto.vendorId !== null) {
      const vendor = await this.requireVendor(dto.vendorId);
      if (!vendor.isActive) throw new BadRequestException('This vendor is inactive');
    }
    let expenseDate: Date | undefined;
    if (dto.expenseDate !== undefined) {
      expenseDate = this.parseExpenseDate(dto.expenseDate);
      await this.assertNotFuture(expenseDate);
    }
    const updated = await this.prisma.expense.update({
      where: { id },
      data: {
        categoryId: dto.categoryId,
        vendorId: dto.vendorId === undefined ? undefined : dto.vendorId,
        amountMinor: dto.amountMinor,
        expenseDate,
        description: dto.description?.trim(),
        paymentMethod: dto.paymentMethod,
      },
      include: EXPENSE_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXPENSE_UPDATED',
      entityType: 'Expense',
      entityId: id,
      before: {
        categoryId: expense.categoryId,
        vendorId: expense.vendorId,
        amountMinor: expense.amountMinor,
        expenseDate: toDateString(expense.expenseDate),
        description: expense.description,
        paymentMethod: expense.paymentMethod,
      },
      after: {
        categoryId: updated.categoryId,
        vendorId: updated.vendorId,
        amountMinor: updated.amountMinor,
        expenseDate: toDateString(updated.expenseDate),
        description: updated.description,
        paymentMethod: updated.paymentMethod,
      },
    });
    const names = await this.userNames([updated.createdById]);
    return this.toPublicExpense(updated, names);
  }

  private async transition(
    actor: AuthenticatedUser,
    id: string,
    to: 'APPROVED' | 'REJECTED' | 'PAID' | 'VOID',
    apply: (expense: ExpenseWithRelations) => Prisma.ExpenseUpdateInput,
    action: string,
    reason?: string | null,
  ): Promise<PublicExpense> {
    const expense = await this.requireExpense(id);
    const error = transitionError(expense.status, to);
    if (error) throw new BadRequestException(error);
    const updated = await this.prisma.expense.update({
      where: { id },
      data: apply(expense),
      include: EXPENSE_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action,
      entityType: 'Expense',
      entityId: id,
      before: { status: expense.status },
      after: { status: updated.status },
      reason: reason ?? null,
    });
    const names = await this.userNames([updated.createdById]);
    return this.toPublicExpense(updated, names);
  }

  async approveExpense(
    actor: AuthenticatedUser,
    id: string,
    dto: ApproveExpenseDto,
  ): Promise<PublicExpense> {
    this.assertApprover(actor);
    return this.transition(actor, id, 'APPROVED', () => ({
      status: 'APPROVED',
      approvedById: actor.id,
      approvedAt: new Date(),
      rejectReason: null,
    }), 'EXPENSE_APPROVED', dto.note ?? null);
  }

  async rejectExpense(
    actor: AuthenticatedUser,
    id: string,
    dto: RejectExpenseDto,
  ): Promise<PublicExpense> {
    this.assertApprover(actor);
    return this.transition(actor, id, 'REJECTED', () => ({
      status: 'REJECTED',
      rejectReason: dto.reason.trim(),
    }), 'EXPENSE_REJECTED', dto.reason.trim());
  }

  async markExpensePaid(
    actor: AuthenticatedUser,
    id: string,
    dto: MarkExpensePaidDto,
  ): Promise<PublicExpense> {
    this.assertRecorder(actor);
    let paidAt: Date;
    if (dto.paidAt !== undefined) {
      paidAt = this.parseExpenseDate(dto.paidAt);
      await this.assertNotFuture(paidAt);
    } else {
      paidAt = this.parseExpenseDate(await this.todayInSchoolTimezone());
    }
    return this.transition(actor, id, 'PAID', () => ({
      status: 'PAID',
      paidAt,
      paidById: actor.id,
    }), 'EXPENSE_PAID');
  }

  async voidExpense(
    actor: AuthenticatedUser,
    id: string,
    dto: VoidExpenseDto,
  ): Promise<PublicExpense> {
    this.assertExpenseStaff(actor);
    return this.transition(actor, id, 'VOID', () => ({
      status: 'VOID',
      voidReason: dto.reason.trim(),
      voidedAt: new Date(),
    }), 'EXPENSE_VOIDED', dto.reason.trim());
  }

  // ── Receipts ────────────────────────────────────────────────────────────

  async uploadReceipt(
    actor: AuthenticatedUser,
    id: string,
    file: Express.Multer.File,
  ): Promise<PublicExpense> {
    this.assertRecorder(actor);
    this.validateReceiptFile(file);
    const expense = await this.requireExpense(id);
    if (expense.status === 'VOID') {
      throw new BadRequestException('Cannot attach a receipt to a void expense');
    }
    const ext = ALLOWED_RECEIPT_MIME_TYPES[file.mimetype];
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `expenses/${id}/${randomUUID()}-${safeName}`;
    const filePath = path.join(this.uploadsDir, storageKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, file.buffer);

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const fileObject = await tx.fileObject.create({
          data: {
            storageKey,
            originalName: file.originalname,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            uploadedById: actor.id,
          },
        });
        return tx.expense.update({
          where: { id },
          data: { receiptFileId: fileObject.id },
          include: EXPENSE_INCLUDE,
        });
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'EXPENSE_RECEIPT_UPLOADED',
        entityType: 'Expense',
        entityId: id,
        before: { receiptFileName: expense.receiptFile?.originalName ?? null },
        after: { receiptFileName: file.originalname, sizeBytes: file.size },
      });
      const names = await this.userNames([updated.createdById]);
      return this.toPublicExpense(updated, names);
    } catch (err) {
      // Roll back the file if the database write failed.
      await fs.unlink(filePath).catch(() => undefined);
      throw err;
    }
  }

  async downloadReceipt(actor: AuthenticatedUser, id: string): Promise<DownloadableFile> {
    this.assertExpenseStaff(actor);
    const expense = await this.requireExpense(id);
    if (!expense.receiptFile) throw new BadRequestException('This expense has no receipt attached');
    const filePath = path.join(this.uploadsDir, expense.receiptFile.storageKey);
    await fs.access(filePath).catch(() => {
      throw new NotFoundException('The stored receipt file is missing');
    });
    return {
      filePath,
      fileName: expense.receiptFile.originalName,
      mimeType: expense.receiptFile.mimeType,
      sizeBytes: expense.receiptFile.sizeBytes,
    };
  }

  /**
   * Remove a receipt from an expense. Only the link is removed — the
   * FileObject row and the file on disk are kept (financial evidence is
   * never deleted), and the removal is audit-logged.
   */
  async deleteReceipt(actor: AuthenticatedUser, id: string): Promise<PublicExpense> {
    this.assertRecorder(actor);
    const expense = await this.requireExpense(id);
    if (!expense.receiptFile) throw new BadRequestException('This expense has no receipt attached');
    const updated = await this.prisma.expense.update({
      where: { id },
      data: { receiptFileId: null },
      include: EXPENSE_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'EXPENSE_RECEIPT_REMOVED',
      entityType: 'Expense',
      entityId: id,
      before: { receiptFileName: expense.receiptFile.originalName },
      after: { receiptFileName: null },
    });
    const names = await this.userNames([updated.createdById]);
    return this.toPublicExpense(updated, names);
  }

  // ── Reports ─────────────────────────────────────────────────────────────

  private async reportRows(from: Date, to: Date): Promise<ReportExpenseRow[]> {
    const rows = await this.prisma.expense.findMany({
      where: { expenseDate: { gte: from, lt: to } },
      include: { category: true, vendor: true },
      orderBy: { expenseDate: 'asc' },
    });
    return rows.map((r) => ({
      amountMinor: r.amountMinor,
      expenseDate: r.expenseDate,
      paymentMethod: r.paymentMethod,
      status: r.status,
      categoryId: r.categoryId,
      categoryName: r.category.name,
      vendorId: r.vendorId,
      vendorName: r.vendor?.name ?? null,
    }));
  }

  async monthlyReport(
    actor: AuthenticatedUser,
    query: MonthlyExpenseReportQueryDto,
  ): Promise<ExpenseMonthlyReport> {
    this.assertExpenseStaff(actor);
    const { from, to } = monthRange(query.year, query.month);
    return aggregateMonthly(query.year, query.month, await this.reportRows(from, to));
  }

  async yearlyReport(
    actor: AuthenticatedUser,
    query: YearlyExpenseReportQueryDto,
  ): Promise<ExpenseYearlyReport> {
    this.assertExpenseStaff(actor);
    const { from, to } = yearRange(query.year);
    return aggregateYearly(query.year, await this.reportRows(from, to));
  }

  async exportExpenses(
    actor: AuthenticatedUser,
    query: ExpenseExportQueryDto,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    this.assertExpenseStaff(actor);
    const where = this.expenseWhere(query);
    const rows = await this.prisma.expense.findMany({
      where,
      include: EXPENSE_INCLUDE,
      orderBy: { expenseDate: 'asc' },
    });
    const names = await this.userNames(rows.map((r) => r.createdById));
    const data = rows.map((r) => this.toPublicExpense(r, names));
    const sheetRows: (string | number)[][] = [
      ['Date', 'Category', 'Vendor', 'Description', 'Method', 'Status', 'Amount', 'Recorded by'],
      ...data.map((e) => [
        e.expenseDate,
        e.categoryName,
        e.vendorName ?? '',
        e.description,
        e.paymentMethod,
        e.status,
        e.amountMinor / 100,
        e.createdByName ?? '',
      ]),
    ];
    return this.toSpreadsheet(sheetRows, `expenses`, query.format ?? 'xlsx');
  }

  async exportMonthlyReport(
    actor: AuthenticatedUser,
    query: ExpenseReportExportQueryDto,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    this.assertExpenseStaff(actor);
    if (query.month === undefined) {
      throw new BadRequestException('month is required for a monthly report export');
    }
    const report = await this.monthlyReport(actor, { year: query.year, month: query.month });
    const rows: (string | number)[][] = [
      [`Expense report — ${report.year}-${String(report.month).padStart(2, '0')}`],
      [],
      ['Total', report.totalMinor / 100],
      ['Expenses', report.expenseCount],
      [],
      ['By category'],
      ['Category', 'Total', 'Expenses'],
      ...report.byCategory.map((c) => [c.categoryName, c.totalMinor / 100, c.expenseCount]),
      [],
      ['By vendor'],
      ['Vendor', 'Total', 'Expenses'],
      ...report.byVendor.map((v) => [v.vendorName, v.totalMinor / 100, v.expenseCount]),
      [],
      ['By payment method'],
      ['Method', 'Total', 'Expenses'],
      ...report.byPaymentMethod.map((m) => [m.method, m.totalMinor / 100, m.expenseCount]),
    ];
    return this.toSpreadsheet(rows, `expense-report-${report.year}-${String(report.month).padStart(2, '0')}`, query.format ?? 'xlsx');
  }

  async exportYearlyReport(
    actor: AuthenticatedUser,
    query: ExpenseReportExportQueryDto,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    this.assertExpenseStaff(actor);
    const report = await this.yearlyReport(actor, { year: query.year });
    const rows: (string | number)[][] = [
      [`Expense report — ${report.year}`],
      [],
      ['Total', report.totalMinor / 100],
      ['Expenses', report.expenseCount],
      [],
      ['By month'],
      ['Month', 'Total', 'Expenses'],
      ...report.byMonth.map((m) => [m.month, m.totalMinor / 100, m.expenseCount]),
      [],
      ['By category'],
      ['Category', 'Total', 'Expenses'],
      ...report.byCategory.map((c) => [c.categoryName, c.totalMinor / 100, c.expenseCount]),
      [],
      ['By vendor'],
      ['Vendor', 'Total', 'Expenses'],
      ...report.byVendor.map((v) => [v.vendorName, v.totalMinor / 100, v.expenseCount]),
    ];
    return this.toSpreadsheet(rows, `expense-report-${report.year}`, query.format ?? 'xlsx');
  }

  private toSpreadsheet(
    rows: (string | number)[][],
    baseName: string,
    format: 'xlsx' | 'csv',
  ): { filename: string; buffer: Buffer; contentType: string } {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Expenses');
    const normalized = format === 'csv' ? 'csv' : 'xlsx';
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: normalized }) as Buffer;
    return {
      filename: `${baseName}.${normalized}`,
      buffer,
      contentType:
        normalized === 'csv'
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
}
