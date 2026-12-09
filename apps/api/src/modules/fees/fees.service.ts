/**
 * Fees service (Module 4): fee structures, discounts/scholarships,
 * late-fine rules, monthly invoices, payments, receipts, defaulters and
 * collection reports.
 *
 * Money rules (architecture §5, §8):
 * - Money is integer minor units throughout.
 * - Balances are DERIVED (invoice total − posted payments), never stored.
 * - Discounts reduce the invoice BEFORE fines are computed.
 * - Late fines are materialised as FINE line items (apply-late-fines, or
 *   when a payment is recorded on an overdue invoice) — never by a
 *   background job the school cannot see.
 * - OVERDUE is derived at read time (past due date + outstanding balance).
 * - Financial records are never hard-deleted: invoices and payments are
 *   voided, structures/discounts/rules are soft-deleted, and every
 *   create/update/void/payment is audit-logged (after commit).
 *
 * Access (Module 4 scope; teachers have read-only invoice access for
 * their own classes — the architecture matrix gave teachers no fee
 * access, the module scope overrides it for invoices only):
 * - SUPER_ADMIN / ADMIN / ACCOUNTANT manage everything.
 * - TEACHER reads invoices (and their receipts) for their own classes.
 * - STUDENT / PARENT read only their own invoices and receipts.
 * Out-of-scope reads are 404, not 403 (no existence leak).
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import type { AcademicYear, Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import {
  FEE_MANAGERS,
  formatMoney,
  type ApplyLateFinesResult,
  type CollectionReport,
  type DefaulterRow,
  type GenerateInvoicesResult,
  type Paginated,
  type PublicDiscount,
  type PublicFeeStructure,
  type PublicInvoice,
  type PublicLateFineRule,
  type PublicPayment,
} from '@sms/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { InventoryService } from '../inventory/inventory.service';
import { SettingsService } from '../settings/settings.service';
import { StudentsService } from '../students/students.service';
import { PrismaService } from '../../prisma/prisma.service';
import {
  addDays,
  computeDiscountLines,
  computeLateFine,
  daysOverdue,
  deriveInvoiceStatus,
  outstandingBalance,
  parseDateString,
  storedStatusAfterPayment,
  sumPostedPayments,
  todayInTimezone,
  toDateString,
} from './fees.money';
import { ReceiptPdfService, type ReceiptPdfData } from './receipt-pdf.service';
import type {
  AddInvoiceItemDto,
  ApplyLateFinesDto,
  CollectionReportQueryDto,
  CreateDiscountDto,
  CreateFeeStructureDto,
  CreateLateFineRuleDto,
  DefaulterQueryDto,
  DiscountQueryDto,
  GenerateInvoicesDto,
  InvoiceQueryDto,
  PaymentQueryDto,
  RecordPaymentDto,
  UpdateDiscountDto,
  UpdateFeeStructureDto,
  UpdateLateFineRuleDto,
  VoidInvoiceDto,
  VoidPaymentDto,
} from './dto/fees.dto';

type InvoiceWithRelations = Prisma.InvoiceGetPayload<{
  include: {
    enrollment: { include: { student: true; class: true; section: true } };
    feeStructure: true;
    items: true;
    payments: { include: { receivedBy: true; receipt: true } };
  };
}>;

type PaymentWithRelations = Prisma.PaymentGetPayload<{
  include: {
    invoice: { include: { enrollment: { include: { student: true } } } };
    receivedBy: true;
    receipt: true;
  };
}>;

const INVOICE_INCLUDE = {
  enrollment: { include: { student: true, class: true, section: true } },
  feeStructure: true,
  items: { orderBy: { createdAt: 'asc' } },
  payments: { include: { receivedBy: true, receipt: true }, orderBy: { paidAt: 'asc' } },
} satisfies Prisma.InvoiceInclude;

const PAYMENT_INCLUDE = {
  invoice: { include: { enrollment: { include: { student: true } } } },
  receivedBy: true,
  receipt: true,
} satisfies Prisma.PaymentInclude;

@Injectable()
export class FeesService {
  private readonly logger = new Logger(FeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly settings: SettingsService,
    private readonly receipts: ReceiptPdfService,
    // Module 8 — circular by design: inventory charges land on invoices
    // (this service) and invoice generation attaches pending charges
    // (inventory service). Both modules import each other via forwardRef.
    @Inject(forwardRef(() => InventoryService))
    private readonly inventory: InventoryService,
  ) {}

  // ── Shared helpers ──────────────────────────────────────────────────────

  private assertFeeManager(actor: AuthenticatedUser): void {
    if (!FEE_MANAGERS.includes(actor.role)) {
      throw new ForbiddenException('Only Super Admin, Admin and Accountant manage fees');
    }
  }

  /** Student ids the caller may see, or null for unrestricted staff. */
  private async ownStudentIds(actor: AuthenticatedUser): Promise<string[] | null> {
    if (actor.role === 'STUDENT') {
      const row = await this.prisma.student.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      return row ? [row.id] : [];
    }
    if (actor.role === 'PARENT') {
      const guardian = await this.prisma.guardian.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      if (!guardian) return [];
      const links = await this.prisma.studentGuardian.findMany({
        where: { guardianId: guardian.id },
        select: { studentId: true },
      });
      return links.map((l) => l.studentId);
    }
    return null;
  }

  private async todayInSchoolTimezone(): Promise<string> {
    const settings = await this.settings.getFull();
    return todayInTimezone(settings.timezone);
  }

  private async requireAcademicYear(id: string): Promise<AcademicYear> {
    const year = await this.prisma.academicYear.findUnique({ where: { id } });
    if (!year) throw new NotFoundException('Academic year not found');
    return year;
  }

  private async resolveYear(academicYearId?: string): Promise<AcademicYear> {
    return academicYearId
      ? this.requireAcademicYear(academicYearId)
      : this.students.currentAcademicYear();
  }

  private async requireClass(academicYearId: string, classId: string) {
    const cls = await this.prisma.class.findFirst({
      where: { id: classId, academicYearId, deletedAt: null },
    });
    if (!cls) throw new NotFoundException('Class not found in this academic year');
    return cls;
  }

  /**
   * Next sequential invoice number for a year: INV-<startYear>-NNNN.
   * Runs inside a transaction under a per-year advisory lock, so two
   * concurrent generations can never receive the same number.
   */
  private async nextInvoiceNo(tx: Prisma.TransactionClient, year: AcademicYear): Promise<string> {
    const startYear = year.startDate.getFullYear();
    const prefix = `INV-${startYear}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(202604, hashtext(${year.id}))`;
    const rows = await tx.invoice.findMany({
      where: { invoiceNo: { startsWith: prefix } },
      select: { invoiceNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const n = parseInt(row.invoiceNo.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  /** Next sequential receipt number for a year: RCT-<startYear>-NNNN. */
  private async nextReceiptNo(tx: Prisma.TransactionClient, year: AcademicYear): Promise<string> {
    const startYear = year.startDate.getFullYear();
    const prefix = `RCT-${startYear}-`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(202605, hashtext(${year.id}))`;
    const rows = await tx.receipt.findMany({
      where: { receiptNo: { startsWith: prefix } },
      select: { receiptNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const n = parseInt(row.receiptNo.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  /** The single active late-fine rule, if any. */
  private async activeRule() {
    return this.prisma.lateFineRule.findFirst({
      where: { isActive: true, deletedAt: null },
    });
  }

  private personName(user: { firstName: string; lastName: string } | null): string | null {
    return user ? `${user.firstName} ${user.lastName}` : null;
  }

  private toPublicStructure(
    structure: Prisma.FeeStructureGetPayload<{
      include: { components: true; class: true; academicYear: true; _count: { select: { invoices: true } } };
    }>,
  ): PublicFeeStructure {
    return {
      id: structure.id,
      academicYearId: structure.academicYearId,
      academicYearName: structure.academicYear.name,
      classId: structure.classId,
      className: structure.class.name,
      name: structure.name,
      billingCycle: structure.billingCycle,
      components: [...structure.components]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((c) => ({
          id: c.id,
          name: c.name,
          amountMinor: c.amountMinor,
          isOptional: c.isOptional,
          sortOrder: c.sortOrder,
        })),
      invoiceCount: structure._count.invoices,
      createdAt: structure.createdAt.toISOString(),
      updatedAt: structure.updatedAt.toISOString(),
    };
  }

  private toPublicDiscount(
    discount: Prisma.DiscountGetPayload<{ include: { student: true; approvedBy: true } }>,
  ): PublicDiscount {
    return {
      id: discount.id,
      studentId: discount.studentId,
      studentName: `${discount.student.firstName} ${discount.student.lastName}`,
      admissionNo: discount.student.admissionNo,
      type: discount.type,
      value: discount.value,
      reason: discount.reason,
      validFrom: toDateString(discount.validFrom),
      validTo: toDateString(discount.validTo),
      approvedByName: this.personName(discount.approvedBy),
      createdAt: discount.createdAt.toISOString(),
      updatedAt: discount.updatedAt.toISOString(),
    };
  }

  private toPublicLateFineRule(
    rule: Prisma.LateFineRuleGetPayload<Record<string, never>>,
  ): PublicLateFineRule {
    return {
      id: rule.id,
      type: rule.type,
      value: rule.value,
      graceDays: rule.graceDays,
      maxMinor: rule.maxMinor,
      isActive: rule.isActive,
      createdAt: rule.createdAt.toISOString(),
      updatedAt: rule.updatedAt.toISOString(),
    };
  }

  private toPublicPayment(payment: PaymentWithRelations): PublicPayment {
    return {
      id: payment.id,
      invoiceId: payment.invoiceId,
      invoiceNo: payment.invoice.invoiceNo,
      amountMinor: payment.amountMinor,
      method: payment.method,
      reference: payment.reference,
      paidAt: payment.paidAt.toISOString(),
      receivedByName: this.personName(payment.receivedBy),
      status: payment.status,
      voidReason: payment.voidReason,
      receipt: payment.receipt ? { id: payment.receipt.id, receiptNo: payment.receipt.receiptNo } : null,
      createdAt: payment.createdAt.toISOString(),
    };
  }

  private toPublicInvoice(invoice: InvoiceWithRelations, asOf: string): PublicInvoice {
    const paid = sumPostedPayments(invoice.payments);
    const outstanding = outstandingBalance(invoice.totalMinor, paid);
    return {
      id: invoice.id,
      invoiceNo: invoice.invoiceNo,
      periodLabel: invoice.periodLabel,
      issueDate: toDateString(invoice.issueDate),
      dueDate: toDateString(invoice.dueDate),
      status: deriveInvoiceStatus(invoice.status, toDateString(invoice.dueDate), outstanding, asOf),
      totalMinor: invoice.totalMinor,
      currency: invoice.currency,
      student: {
        id: invoice.enrollment.student.id,
        admissionNo: invoice.enrollment.student.admissionNo,
        firstName: invoice.enrollment.student.firstName,
        lastName: invoice.enrollment.student.lastName,
      },
      className: invoice.enrollment.class.name,
      sectionName: invoice.enrollment.section.name,
      feeStructureName: invoice.feeStructure.name,
      paidMinor: paid,
      outstandingMinor: outstanding,
      daysOverdue: outstanding > 0 ? daysOverdue(toDateString(invoice.dueDate), asOf) : 0,
      items: invoice.items.map((item) => ({
        id: item.id,
        description: item.description,
        amountMinor: item.amountMinor,
        sourceType: item.sourceType,
        sourceId: item.sourceId,
      })),
      payments: invoice.payments.map((p) =>
        this.toPublicPayment({
          ...p,
          invoice: { invoiceNo: invoice.invoiceNo, enrollment: { student: invoice.enrollment.student } },
        } as PaymentWithRelations),
      ),
      voidReason: invoice.voidReason,
      createdAt: invoice.createdAt.toISOString(),
      updatedAt: invoice.updatedAt.toISOString(),
    };
  }

  /** Load an invoice the caller may read, or 404 (no existence leak). */
  private async loadInvoiceForRead(actor: AuthenticatedUser, id: string): Promise<InvoiceWithRelations> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, deletedAt: null },
      include: INVOICE_INCLUDE,
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN' || actor.role === 'ACCOUNTANT') {
      return invoice;
    }
    if (actor.role === 'TEACHER') {
      const classIds = await this.students.teacherClassIds(actor.id);
      if (classIds.includes(invoice.enrollment.classId)) return invoice;
      throw new NotFoundException('Invoice not found');
    }
    const own = await this.ownStudentIds(actor);
    if (own?.includes(invoice.enrollment.studentId)) return invoice;
    throw new NotFoundException('Invoice not found');
  }

  private async requireInvoice(id: string): Promise<InvoiceWithRelations> {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, deletedAt: null },
      include: INVOICE_INCLUDE,
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  private async requirePayment(id: string): Promise<PaymentWithRelations> {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      include: PAYMENT_INCLUDE,
    });
    if (!payment) throw new NotFoundException('Payment not found');
    return payment;
  }

  // ── Fee structures ──────────────────────────────────────────────────────

  async createStructure(actor: AuthenticatedUser, dto: CreateFeeStructureDto): Promise<PublicFeeStructure> {
    this.assertFeeManager(actor);
    const year = await this.resolveYear(dto.academicYearId);
    const cls = await this.prisma.class.findFirst({
      where: { id: dto.classId, academicYearId: year.id, deletedAt: null },
    });
    if (!cls) throw new NotFoundException('Class not found in this academic year');
    // Serialise per class with an advisory lock: the check-then-create for
    // "one active structure per class per year" is atomic.
    const structure = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(202606, hashtext(${dto.classId}))`;
      const existing = await tx.feeStructure.findFirst({
        where: { academicYearId: year.id, classId: dto.classId, deletedAt: null },
      });
      if (existing) {
        throw new ConflictException('A fee structure already exists for this class in this academic year');
      }
      return tx.feeStructure.create({
        data: {
          academicYearId: year.id,
          classId: dto.classId,
          name: dto.name,
          billingCycle: dto.billingCycle ?? 'MONTHLY',
          createdById: actor.id,
          components: {
            create: dto.components.map((c, i) => ({
              name: c.name,
              amountMinor: c.amountMinor,
              isOptional: c.isOptional ?? false,
              sortOrder: c.sortOrder ?? i,
              createdById: actor.id,
            })),
          },
        },
        include: {
          components: true,
          class: true,
          academicYear: true,
          _count: { select: { invoices: true } },
        },
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'FEE_STRUCTURE_CREATED',
      entityType: 'FeeStructure',
      entityId: structure.id,
      after: { classId: dto.classId, name: dto.name, billingCycle: structure.billingCycle },
    });
    return this.toPublicStructure(structure);
  }

  async listStructures(
    actor: AuthenticatedUser,
    academicYearId?: string,
    classId?: string,
  ): Promise<PublicFeeStructure[]> {
    this.assertFeeManager(actor);
    const year = await this.resolveYear(academicYearId);
    const structures = await this.prisma.feeStructure.findMany({
      where: {
        academicYearId: year.id,
        deletedAt: null,
        ...(classId ? { classId } : {}),
      },
      include: {
        components: true,
        class: true,
        academicYear: true,
        _count: { select: { invoices: true } },
      },
      orderBy: [{ class: { level: 'asc' } }, { name: 'asc' }],
    });
    return structures.map((s) => this.toPublicStructure(s));
  }

  async getStructure(actor: AuthenticatedUser, id: string): Promise<PublicFeeStructure> {
    this.assertFeeManager(actor);
    const structure = await this.prisma.feeStructure.findFirst({
      where: { id, deletedAt: null },
      include: {
        components: true,
        class: true,
        academicYear: true,
        _count: { select: { invoices: true } },
      },
    });
    if (!structure) throw new NotFoundException('Fee structure not found');
    return this.toPublicStructure(structure);
  }

  async updateStructure(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateFeeStructureDto,
  ): Promise<PublicFeeStructure> {
    this.assertFeeManager(actor);
    const existing = await this.prisma.feeStructure.findFirst({
      where: { id, deletedAt: null },
      include: { components: true },
    });
    if (!existing) throw new NotFoundException('Fee structure not found');
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.components) {
        await tx.feeComponent.deleteMany({ where: { feeStructureId: id } });
        await tx.feeComponent.createMany({
          data: dto.components.map((c, i) => ({
            feeStructureId: id,
            name: c.name,
            amountMinor: c.amountMinor,
            isOptional: c.isOptional ?? false,
            sortOrder: c.sortOrder ?? i,
            createdById: actor.id,
          })),
        });
      }
      return tx.feeStructure.update({
        where: { id },
        data: { name: dto.name, billingCycle: dto.billingCycle },
        include: {
          components: true,
          class: true,
          academicYear: true,
          _count: { select: { invoices: true } },
        },
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'FEE_STRUCTURE_UPDATED',
      entityType: 'FeeStructure',
      entityId: id,
      before: { name: existing.name, billingCycle: existing.billingCycle, components: existing.components.length },
      after: { name: updated.name, billingCycle: updated.billingCycle, components: updated.components.length },
    });
    return this.toPublicStructure(updated);
  }

  async deleteStructure(actor: AuthenticatedUser, id: string): Promise<{ message: string }> {
    this.assertFeeManager(actor);
    const structure = await this.prisma.feeStructure.findFirst({
      where: { id, deletedAt: null },
      include: { _count: { select: { invoices: true } } },
    });
    if (!structure) throw new NotFoundException('Fee structure not found');
    if (structure._count.invoices > 0) {
      throw new BadRequestException('Cannot delete a fee structure with issued invoices');
    }
    await this.prisma.feeStructure.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'FEE_STRUCTURE_DELETED',
      entityType: 'FeeStructure',
      entityId: id,
      before: { name: structure.name },
    });
    return { message: 'Fee structure deleted' };
  }

  // ── Discounts / scholarships ────────────────────────────────────────────

  private assertDiscountValue(type: string, value: number): void {
    if (type === 'PERCENT' && value > 100) {
      throw new BadRequestException('Percentage discount cannot exceed 100');
    }
  }

  async createDiscount(actor: AuthenticatedUser, dto: CreateDiscountDto): Promise<PublicDiscount> {
    this.assertFeeManager(actor);
    this.assertDiscountValue(dto.type, dto.value);
    if (dto.validFrom > dto.validTo) {
      throw new BadRequestException('Valid from must be on or before valid to');
    }
    const student = await this.prisma.student.findFirst({
      where: { id: dto.studentId, deletedAt: null },
    });
    if (!student) throw new NotFoundException('Student not found');
    const discount = await this.prisma.discount.create({
      data: {
        studentId: dto.studentId,
        type: dto.type,
        value: dto.value,
        reason: dto.reason,
        validFrom: parseDateString(dto.validFrom),
        validTo: parseDateString(dto.validTo),
        approvedById: actor.id,
        createdById: actor.id,
      },
      include: { student: true, approvedBy: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DISCOUNT_CREATED',
      entityType: 'Discount',
      entityId: discount.id,
      after: { studentId: dto.studentId, type: dto.type, value: dto.value, reason: dto.reason },
    });
    return this.toPublicDiscount(discount);
  }

  async listDiscounts(
    actor: AuthenticatedUser,
    query: DiscountQueryDto,
  ): Promise<Paginated<PublicDiscount>> {
    this.assertFeeManager(actor);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.DiscountWhereInput = {
      deletedAt: null,
      ...(query.studentId ? { studentId: query.studentId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.discount.findMany({
        where,
        include: { student: true, approvedBy: true },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.discount.count({ where }),
    ]);
    return { data: rows.map((d) => this.toPublicDiscount(d)), meta: { total, page, pageSize } };
  }

  async getDiscount(actor: AuthenticatedUser, id: string): Promise<PublicDiscount> {
    this.assertFeeManager(actor);
    const discount = await this.prisma.discount.findFirst({
      where: { id, deletedAt: null },
      include: { student: true, approvedBy: true },
    });
    if (!discount) throw new NotFoundException('Discount not found');
    return this.toPublicDiscount(discount);
  }

  async updateDiscount(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateDiscountDto,
  ): Promise<PublicDiscount> {
    this.assertFeeManager(actor);
    const existing = await this.prisma.discount.findFirst({
      where: { id, deletedAt: null },
      include: { student: true, approvedBy: true },
    });
    if (!existing) throw new NotFoundException('Discount not found');
    const type = dto.type ?? existing.type;
    const value = dto.value ?? existing.value;
    this.assertDiscountValue(type, value);
    const validFrom = dto.validFrom ?? toDateString(existing.validFrom);
    const validTo = dto.validTo ?? toDateString(existing.validTo);
    if (validFrom > validTo) {
      throw new BadRequestException('Valid from must be on or before valid to');
    }
    const updated = await this.prisma.discount.update({
      where: { id },
      data: {
        type: dto.type,
        value: dto.value,
        reason: dto.reason,
        validFrom: dto.validFrom ? parseDateString(dto.validFrom) : undefined,
        validTo: dto.validTo ? parseDateString(dto.validTo) : undefined,
      },
      include: { student: true, approvedBy: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DISCOUNT_UPDATED',
      entityType: 'Discount',
      entityId: id,
      before: { type: existing.type, value: existing.value, reason: existing.reason },
      after: { type: updated.type, value: updated.value, reason: updated.reason },
    });
    return this.toPublicDiscount(updated);
  }

  async deleteDiscount(actor: AuthenticatedUser, id: string): Promise<{ message: string }> {
    this.assertFeeManager(actor);
    const discount = await this.prisma.discount.findFirst({ where: { id, deletedAt: null } });
    if (!discount) throw new NotFoundException('Discount not found');
    await this.prisma.discount.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DISCOUNT_DELETED',
      entityType: 'Discount',
      entityId: id,
      before: { studentId: discount.studentId, type: discount.type, value: discount.value },
    });
    return { message: 'Discount deleted' };
  }

  // ── Late-fine rules ─────────────────────────────────────────────────────

  private assertFineValue(type: string, value: number): void {
    if (type === 'PERCENT' && value > 100) {
      throw new BadRequestException('Percentage fine cannot exceed 100');
    }
  }

  async createLateFineRule(
    actor: AuthenticatedUser,
    dto: CreateLateFineRuleDto,
  ): Promise<PublicLateFineRule> {
    this.assertFeeManager(actor);
    this.assertFineValue(dto.type, dto.value);
    const rule = await this.prisma.$transaction(async (tx) => {
      if (dto.isActive) {
        await tx.lateFineRule.updateMany({ where: { isActive: true }, data: { isActive: false } });
      }
      return tx.lateFineRule.create({
        data: {
          type: dto.type,
          value: dto.value,
          graceDays: dto.graceDays ?? 0,
          maxMinor: dto.maxMinor ?? null,
          isActive: dto.isActive ?? false,
          createdById: actor.id,
        },
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'LATE_FINE_RULE_CREATED',
      entityType: 'LateFineRule',
      entityId: rule.id,
      after: { type: dto.type, value: dto.value, graceDays: rule.graceDays, isActive: rule.isActive },
    });
    return this.toPublicLateFineRule(rule);
  }

  async listLateFineRules(actor: AuthenticatedUser): Promise<PublicLateFineRule[]> {
    this.assertFeeManager(actor);
    const rules = await this.prisma.lateFineRule.findMany({
      where: { deletedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    return rules.map((r) => this.toPublicLateFineRule(r));
  }

  async updateLateFineRule(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateLateFineRuleDto,
  ): Promise<PublicLateFineRule> {
    this.assertFeeManager(actor);
    const existing = await this.prisma.lateFineRule.findFirst({ where: { id, deletedAt: null } });
    if (!existing) throw new NotFoundException('Late-fine rule not found');
    if (dto.value !== undefined) this.assertFineValue(existing.type, dto.value);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isActive) {
        await tx.lateFineRule.updateMany({
          where: { isActive: true, id: { not: id } },
          data: { isActive: false },
        });
      }
      return tx.lateFineRule.update({
        where: { id },
        data: {
          value: dto.value,
          graceDays: dto.graceDays,
          maxMinor: dto.maxMinor,
          isActive: dto.isActive,
        },
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'LATE_FINE_RULE_UPDATED',
      entityType: 'LateFineRule',
      entityId: id,
      before: { value: existing.value, graceDays: existing.graceDays, isActive: existing.isActive },
      after: { value: updated.value, graceDays: updated.graceDays, isActive: updated.isActive },
    });
    return this.toPublicLateFineRule(updated);
  }

  async deleteLateFineRule(actor: AuthenticatedUser, id: string): Promise<{ message: string }> {
    this.assertFeeManager(actor);
    const rule = await this.prisma.lateFineRule.findFirst({ where: { id, deletedAt: null } });
    if (!rule) throw new NotFoundException('Late-fine rule not found');
    if (rule.isActive) {
      throw new BadRequestException('Deactivate the rule before deleting it');
    }
    await this.prisma.lateFineRule.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'LATE_FINE_RULE_DELETED',
      entityType: 'LateFineRule',
      entityId: id,
      before: { type: rule.type, value: rule.value },
    });
    return { message: 'Late-fine rule deleted' };
  }

  // ── Invoices ────────────────────────────────────────────────────────────

  async generateInvoices(actor: AuthenticatedUser, dto: GenerateInvoicesDto): Promise<GenerateInvoicesResult> {
    this.assertFeeManager(actor);
    const year = await this.resolveYear(dto.academicYearId);
    const today = await this.todayInSchoolTimezone();
    const issueDate = dto.issueDate ?? today;
    if (issueDate > today) {
      throw new BadRequestException('Issue date cannot be in the future');
    }
    let issue: Date;
    try {
      issue = parseDateString(issueDate);
    } catch {
      throw new BadRequestException('issueDate is not a real calendar date');
    }
    const settings = await this.settings.getFull();
    const dueDate = addDays(issueDate, settings.invoiceDueDays);

    // Phase 7 — per-student generation: restrict to the student's
    // enrolment (the fee screen generates one student's month without
    // touching the rest of the class). A studentId that is not enrolled
    // this year is a plain error, not a silent no-op.
    let studentClassId: string | null = null;
    if (dto.studentId) {
      const enrollment = await this.prisma.enrollment.findFirst({
        where: { academicYearId: year.id, studentId: dto.studentId, status: 'ACTIVE' },
        select: { classId: true },
      });
      if (!enrollment) {
        throw new BadRequestException('Student is not enrolled this year');
      }
      if (dto.classId && dto.classId !== enrollment.classId) {
        throw new BadRequestException('Student is not in the selected class');
      }
      studentClassId = enrollment.classId;
    }

    const classes = studentClassId
      ? [await this.requireClass(year.id, studentClassId)]
      : dto.classId
        ? [await this.requireClass(year.id, dto.classId)]
        : await this.prisma.class.findMany({
            where: { academicYearId: year.id, deletedAt: null },
            orderBy: { level: 'asc' },
          });

    const result: GenerateInvoicesResult = {
      academicYearId: year.id,
      periodLabel: dto.period,
      generated: 0,
      skippedExisting: 0,
      classesWithoutStructure: [],
      invoiceIds: [],
    };
    const auditEntries: {
      action: string;
      entityType: string;
      entityId: string;
      after: Record<string, string | number>;
    }[] = [];

    for (const cls of classes) {
      const structure = await this.prisma.feeStructure.findFirst({
        where: { academicYearId: year.id, classId: cls.id, deletedAt: null },
        include: { components: { orderBy: { sortOrder: 'asc' } } },
      });
      if (!structure || structure.billingCycle !== 'MONTHLY') {
        result.classesWithoutStructure.push({ classId: cls.id, className: cls.name });
        continue;
      }
      const enrollments = await this.prisma.enrollment.findMany({
        where: {
          academicYearId: year.id,
          classId: cls.id,
          status: 'ACTIVE',
          ...(dto.studentId ? { studentId: dto.studentId } : {}),
          student: { deletedAt: null },
        },
        include: { student: true },
      });
      for (const enrollment of enrollments) {
        const existing = await this.prisma.invoice.findFirst({
          where: { enrollmentId: enrollment.id, periodLabel: dto.period, feeStructureId: structure.id },
        });
        if (existing) {
          result.skippedExisting += 1;
          continue;
        }
        // Discounts valid on the issue date, oldest first.
        const discounts = await this.prisma.discount.findMany({
          where: {
            studentId: enrollment.studentId,
            deletedAt: null,
            validFrom: { lte: issue },
            validTo: { gte: issue },
          },
          orderBy: { createdAt: 'asc' },
        });
        // Only mandatory components are copied onto generated invoices;
        // optional ones are added to individual invoices by hand.
        const mandatory = structure.components.filter((c) => !c.isOptional);
        const feeSubtotal = mandatory.reduce((sum, c) => sum + c.amountMinor, 0);
        const discountLines = computeDiscountLines(
          feeSubtotal,
          discounts.map((d) => ({ id: d.id, type: d.type, value: d.value, reason: d.reason })),
        );
        const items = [
          ...mandatory.map((c) => ({
            description: c.name,
            amountMinor: c.amountMinor,
            sourceType: 'FEE' as const,
            sourceId: c.id,
            createdById: actor.id,
          })),
          ...discountLines.map((l) => ({
            description: l.description,
            amountMinor: l.amountMinor,
            sourceType: 'DISCOUNT' as const,
            sourceId: l.discountId,
            createdById: actor.id,
          })),
        ];
        const total = items.reduce((sum, i) => sum + i.amountMinor, 0);
        const invoice = await this.prisma.$transaction(async (tx) => {
          const invoiceNo = await this.nextInvoiceNo(tx, year);
          const created = await tx.invoice.create({
            data: {
              invoiceNo,
              enrollmentId: enrollment.id,
              feeStructureId: structure.id,
              periodLabel: dto.period,
              issueDate: issue,
              dueDate: parseDateString(dueDate),
              // A fully-discounted invoice is paid from the start.
              status: total === 0 ? 'PAID' : 'ISSUED',
              totalMinor: total,
              currency: settings.currency,
              createdById: actor.id,
              items: { create: items },
            },
          });
          // Module 8 — attach any pending inventory charges for this
          // enrolment to the invoice just created (same transaction, so
          // the charge can never land without its invoice line).
          const attached = await this.inventory.attachPendingChargesInTx(
            tx,
            enrollment.id,
            created.id,
            actor.id,
          );
          if (attached.attachedCount === 0) return created;
          return tx.invoice.findUniqueOrThrow({ where: { id: created.id } });
        });
        result.generated += 1;
        result.invoiceIds.push(invoice.id);
        auditEntries.push({
          action: 'INVOICE_GENERATED',
          entityType: 'Invoice',
          entityId: invoice.id,
          after: { invoiceNo: invoice.invoiceNo, periodLabel: dto.period, totalMinor: invoice.totalMinor },
        });
      }
    }
    for (const entry of auditEntries) {
      await this.audit.write({ actorId: actor.id, ...entry });
    }
    return result;
  }

  async listInvoices(actor: AuthenticatedUser, query: InvoiceQueryDto): Promise<Paginated<PublicInvoice>> {
    const year = await this.resolveYear(query.academicYearId);
    const today = await this.todayInSchoolTimezone();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const enrollmentWhere: Prisma.EnrollmentWhereInput = { academicYearId: year.id };
    if (actor.role === 'TEACHER') {
      const classIds = await this.students.teacherClassIds(actor.id);
      if (query.classId) {
        if (!classIds.includes(query.classId)) {
          return { data: [], meta: { total: 0, page, pageSize } };
        }
        enrollmentWhere.classId = query.classId;
      } else {
        enrollmentWhere.classId = { in: classIds };
      }
    } else if (query.classId) {
      enrollmentWhere.classId = query.classId;
    }
    if (query.sectionId) enrollmentWhere.sectionId = query.sectionId;
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      const own = await this.ownStudentIds(actor);
      if (query.studentId) {
        enrollmentWhere.studentId = own?.includes(query.studentId) ? query.studentId : { in: [] };
      } else {
        enrollmentWhere.studentId = { in: own ?? [] };
      }
    } else if (query.studentId) {
      enrollmentWhere.studentId = query.studentId;
    }

    const where: Prisma.InvoiceWhereInput = { enrollment: enrollmentWhere, deletedAt: null };
    if (query.period) where.periodLabel = query.period;
    if (query.search) {
      const s = query.search;
      where.OR = [
        { invoiceNo: { contains: s, mode: 'insensitive' } },
        { enrollment: { student: { firstName: { contains: s, mode: 'insensitive' } } } },
        { enrollment: { student: { lastName: { contains: s, mode: 'insensitive' } } } },
        { enrollment: { student: { admissionNo: { contains: s, mode: 'insensitive' } } } },
      ];
    }

    const orderBy: Prisma.InvoiceOrderByWithRelationInput[] = [
      { [query.sort ?? 'issueDate']: query.order ?? 'desc' },
      { invoiceNo: 'asc' },
    ];

    // OVERDUE is derived, so it cannot be a database filter: fetch the
    // candidates and filter by the derived balance in memory (the overdue
    // set is small; the page is sliced after filtering).
    if (query.status === 'OVERDUE') {
      const candidates = await this.prisma.invoice.findMany({
        where: {
          ...where,
          status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          dueDate: { lt: parseDateString(today) },
        },
        include: INVOICE_INCLUDE,
        orderBy,
      });
      const overdue = candidates.filter(
        (inv) => outstandingBalance(inv.totalMinor, sumPostedPayments(inv.payments)) > 0,
      );
      const total = overdue.length;
      const pageRows = overdue.slice((page - 1) * pageSize, page * pageSize);
      return {
        data: pageRows.map((inv) => this.toPublicInvoice(inv, today)),
        meta: { total, page, pageSize },
      };
    }

    if (query.status) where.status = query.status;
    const [rows, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        include: INVOICE_INCLUDE,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.invoice.count({ where }),
    ]);
    return {
      data: rows.map((inv) => this.toPublicInvoice(inv, today)),
      meta: { total, page, pageSize },
    };
  }

  async getInvoice(actor: AuthenticatedUser, id: string): Promise<PublicInvoice> {
    const invoice = await this.loadInvoiceForRead(actor, id);
    const today = await this.todayInSchoolTimezone();
    return this.toPublicInvoice(invoice, today);
  }

  async voidInvoice(actor: AuthenticatedUser, id: string, dto: VoidInvoiceDto): Promise<PublicInvoice> {
    this.assertFeeManager(actor);
    const invoice = await this.requireInvoice(id);
    if (invoice.status === 'VOID') {
      throw new BadRequestException('Invoice is already void');
    }
    const updated = await this.prisma.invoice.update({
      where: { id },
      data: { status: 'VOID', voidReason: dto.reason, voidedAt: new Date() },
      include: INVOICE_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVOICE_VOIDED',
      entityType: 'Invoice',
      entityId: id,
      before: { invoiceNo: invoice.invoiceNo, status: invoice.status, totalMinor: invoice.totalMinor },
      after: { status: 'VOID' },
      reason: dto.reason,
    });
    const today = await this.todayInSchoolTimezone();
    return this.toPublicInvoice(updated, today);
  }

  async addInvoiceItem(
    actor: AuthenticatedUser,
    id: string,
    dto: AddInvoiceItemDto,
  ): Promise<PublicInvoice> {
    this.assertFeeManager(actor);
    const invoice = await this.requireInvoice(id);
    if (invoice.status === 'VOID') {
      throw new BadRequestException('Cannot add a line to a void invoice');
    }
    if (invoice.status === 'PAID') {
      throw new BadRequestException('Cannot add a line to a paid invoice');
    }
    if (invoice.status === 'DRAFT') {
      throw new BadRequestException('Cannot add a line to a draft invoice');
    }
    const currency = (await this.settings.getFull()).currency;
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.invoiceItem.create({
        data: {
          invoiceId: id,
          description: dto.description,
          amountMinor: dto.amountMinor,
          sourceType: dto.sourceType,
          sourceId: dto.sourceId ?? null,
          createdById: actor.id,
        },
      });
      const items = await tx.invoiceItem.findMany({
        where: { invoiceId: id },
        select: { amountMinor: true },
      });
      const totalMinor = items.reduce((sum, i) => sum + i.amountMinor, 0);
      // Phase 7 — a negative adjustment line (manual discount) must never
      // take the invoice total below what is already paid; the balance is
      // derived, so a negative outstanding would silently over-credit.
      const paidMinor = sumPostedPayments(invoice.payments);
      if (totalMinor < paidMinor) {
        throw new BadRequestException(
          `This adjustment would take the invoice total (${formatMoney(totalMinor, currency)}) below the amount already paid (${formatMoney(paidMinor, currency)})`,
        );
      }
      return tx.invoice.update({
        where: { id },
        data: { totalMinor },
        include: INVOICE_INCLUDE,
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'INVOICE_ITEM_ADDED',
      entityType: 'Invoice',
      entityId: id,
      after: { description: dto.description, amountMinor: dto.amountMinor, sourceType: dto.sourceType },
    });
    const today = await this.todayInSchoolTimezone();
    return this.toPublicInvoice(updated, today);
  }

  // ── Module 8 — inventory charge lines (transaction-owned) ─────────────
  //
  // These helpers run inside a transaction owned by the caller (a sale
  // creation or an invoice generation), so the inventory charge and its
  // invoice line are always written atomically. They only touch the
  // invoice's lines/total/status — the charge row itself stays owned by
  // the inventory service, which updates it in the same transaction.

  /**
   * Add an INVENTORY line for an inventory charge and recompute the
   * invoice total + stored status from the posted payments. The caller
   * must only call this for an ISSUED / PARTIALLY_PAID invoice, or for
   * an invoice created in the same transaction (generation hook).
   * Returns the created line id and the new total.
   */
  async addInventoryChargeLineInTx(
    tx: Prisma.TransactionClient,
    invoiceId: string,
    chargeId: string,
    description: string,
    amountMinor: number,
    actorId: string,
  ): Promise<{ lineId: string; totalMinor: number }> {
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
      throw new BadRequestException('Inventory charge amount must be a positive integer');
    }
    const line = await tx.invoiceItem.create({
      data: {
        invoiceId,
        description,
        amountMinor,
        sourceType: 'INVENTORY',
        sourceId: chargeId,
        createdById: actorId,
      },
    });
    const totalMinor = await this.recomputeInvoiceTotalInTx(tx, invoiceId);
    return { lineId: line.id, totalMinor };
  }

  /**
   * Remove an INVENTORY line (sale void) and recompute the invoice total
   * + stored status. Refuses when the invoice is PAID or DRAFT (a paid
   * invoice is refunded through Fees, not by rewriting it) and when the
   * posted payments would exceed the reduced total. A VOID invoice keeps
   * its lines as history — the line is left in place and the caller only
   * marks the charge REVERSED.
   */
  async removeInventoryChargeLineInTx(
    tx: Prisma.TransactionClient,
    lineId: string,
  ): Promise<{ invoiceId: string; totalMinor: number; removed: boolean }> {
    const line = await tx.invoiceItem.findUnique({
      where: { id: lineId },
      include: { invoice: { include: { payments: true } } },
    });
    if (!line) throw new NotFoundException('Invoice line not found');
    const invoice = line.invoice;
    if (invoice.status === 'VOID') {
      return { invoiceId: invoice.id, totalMinor: invoice.totalMinor, removed: false };
    }
    if (invoice.status === 'PAID' || invoice.status === 'DRAFT') {
      throw new BadRequestException(
        'Cannot reverse a charge on a paid or draft invoice — refund it through Fees instead',
      );
    }
    const paidMinor = sumPostedPayments(invoice.payments);
    if (paidMinor > invoice.totalMinor - line.amountMinor) {
      throw new BadRequestException(
        'Cannot reverse this charge: payments already exceed the reduced invoice total',
      );
    }
    await tx.invoiceItem.delete({ where: { id: lineId } });
    const totalMinor = await this.recomputeInvoiceTotalInTx(tx, invoice.id);
    return { invoiceId: invoice.id, totalMinor, removed: true };
  }

  /**
   * Recompute an invoice's total from its lines and refresh its stored
   * status from the posted payments. Shared by the Module 8 line
   * helpers above; the manual add-item endpoint keeps its own inline
   * recompute (Module 4 behaviour, unchanged).
   */
  private async recomputeInvoiceTotalInTx(
    tx: Prisma.TransactionClient,
    invoiceId: string,
  ): Promise<number> {
    const items = await tx.invoiceItem.findMany({
      where: { invoiceId },
      select: { amountMinor: true },
    });
    const totalMinor = items.reduce((sum, i) => sum + i.amountMinor, 0);
    const payments = await tx.payment.findMany({
      where: { invoiceId, status: 'POSTED' },
      select: { amountMinor: true, status: true },
    });
    const paidMinor = sumPostedPayments(payments);
    await tx.invoice.update({
      where: { id: invoiceId },
      data: { totalMinor, status: storedStatusAfterPayment(totalMinor, paidMinor) },
    });
    return totalMinor;
  }

  /**
   * Materialise (or refresh) the fine line for one invoice inside a
   * transaction. At most one FINE line ever exists per invoice: it is
   * updated when the rule or the overdue days change, and removed when
   * the computed fine is zero. Returns the new total and fine amount.
   */
  private async applyFinesInTx(
    tx: Prisma.TransactionClient,
    invoice: InvoiceWithRelations,
    rule: { id: string; type: 'PERCENT' | 'FIXED' | 'PER_DAY'; value: number; graceDays: number; maxMinor: number | null },
    asOf: string,
    actorId: string,
  ): Promise<{ totalMinor: number; fineMinor: number }> {
    const subtotal = invoice.items
      .filter((i) => i.sourceType !== 'FINE')
      .reduce((sum, i) => sum + i.amountMinor, 0);
    const { amountMinor, daysPastDue } = computeLateFine(
      subtotal,
      toDateString(invoice.dueDate),
      asOf,
      rule,
    );
    const existingFine = invoice.items.find((i) => i.sourceType === 'FINE');
    if (amountMinor === 0) {
      if (existingFine) {
        await tx.invoiceItem.delete({ where: { id: existingFine.id } });
      }
    } else if (existingFine) {
      await tx.invoiceItem.update({
        where: { id: existingFine.id },
        data: {
          amountMinor,
          sourceId: rule.id,
          description: `Late fine — ${daysPastDue} day${daysPastDue === 1 ? '' : 's'} overdue`,
        },
      });
    } else {
      await tx.invoiceItem.create({
        data: {
          invoiceId: invoice.id,
          description: `Late fine — ${daysPastDue} day${daysPastDue === 1 ? '' : 's'} overdue`,
          amountMinor,
          sourceType: 'FINE',
          sourceId: rule.id,
          createdById: actorId,
        },
      });
    }
    const items = await tx.invoiceItem.findMany({
      where: { invoiceId: invoice.id },
      select: { amountMinor: true },
    });
    const totalMinor = items.reduce((sum, i) => sum + i.amountMinor, 0);
    await tx.invoice.update({ where: { id: invoice.id }, data: { totalMinor } });
    return { totalMinor, fineMinor: amountMinor };
  }

  async applyLateFines(actor: AuthenticatedUser, dto: ApplyLateFinesDto): Promise<ApplyLateFinesResult> {
    this.assertFeeManager(actor);
    const year = await this.resolveYear(dto.academicYearId);
    const asOf = dto.asOfDate ?? (await this.todayInSchoolTimezone());
    const rule = await this.activeRule();
    if (!rule) {
      return { asOfDate: asOf, processed: 0, fined: 0, totalFineMinor: 0 };
    }
    const invoices = await this.prisma.invoice.findMany({
      where: {
        enrollment: { academicYearId: year.id },
        status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
        dueDate: { lt: parseDateString(asOf) },
        deletedAt: null,
      },
      include: INVOICE_INCLUDE,
    });
    let fined = 0;
    let totalFineMinor = 0;
    const auditEntries: { entityId: string; after: Record<string, string | number> }[] = [];
    for (const invoice of invoices) {
      const { fineMinor } = await this.prisma.$transaction(async (tx) =>
        this.applyFinesInTx(tx, invoice, rule, asOf, actor.id),
      );
      if (fineMinor > 0) {
        fined += 1;
        totalFineMinor += fineMinor;
        auditEntries.push({
          entityId: invoice.id,
          after: { invoiceNo: invoice.invoiceNo, fineMinor, ruleId: rule.id, asOfDate: asOf },
        });
      }
    }
    for (const entry of auditEntries) {
      await this.audit.write({
        actorId: actor.id,
        action: 'LATE_FINE_APPLIED',
        entityType: 'Invoice',
        ...entry,
      });
    }
    return { asOfDate: asOf, processed: invoices.length, fined, totalFineMinor };
  }

  // ── Payments ────────────────────────────────────────────────────────────

  async recordPayment(
    actor: AuthenticatedUser,
    dto: RecordPaymentDto,
    idempotencyKey?: string,
  ): Promise<PublicPayment> {
    this.assertFeeManager(actor);
    // Idempotent replay: a repeat submission with the same key returns
    // the original payment instead of recording a second one.
    if (idempotencyKey) {
      const existing = await this.prisma.payment.findUnique({
        where: { idempotencyKey },
        include: PAYMENT_INCLUDE,
      });
      if (existing) return this.toPublicPayment(existing);
    }
    const invoice = await this.requireInvoice(dto.invoiceId);
    if (invoice.status === 'VOID') {
      throw new BadRequestException('Cannot record a payment on a voided invoice');
    }
    if (invoice.status === 'DRAFT') {
      throw new BadRequestException('Cannot record a payment on a draft invoice');
    }
    const today = await this.todayInSchoolTimezone();
    const settings = await this.settings.getFull();
    const result = await this.prisma.$transaction(async (tx) => {
      // Fines accrue first: a payment on an overdue invoice always
      // includes the fine the rule has earned by today.
      const rule = await tx.lateFineRule.findFirst({ where: { isActive: true, deletedAt: null } });
      let totalMinor = invoice.totalMinor;
      if (rule) {
        const applied = await this.applyFinesInTx(tx, invoice, rule, today, actor.id);
        totalMinor = applied.totalMinor;
      }
      const paid = sumPostedPayments(invoice.payments);
      const outstanding = outstandingBalance(totalMinor, paid);
      if (dto.amountMinor > outstanding) {
        throw new BadRequestException(
          `Payment of ${formatMoney(dto.amountMinor, settings.currency)} exceeds the outstanding balance of ${formatMoney(outstanding, settings.currency)}`,
        );
      }
      const paidAt = dto.paidAt ? new Date(dto.paidAt) : new Date();
      const payment = await tx.payment.create({
        data: {
          invoiceId: invoice.id,
          amountMinor: dto.amountMinor,
          method: dto.method,
          reference: dto.reference ?? null,
          paidAt,
          receivedById: actor.id,
          status: 'POSTED',
          idempotencyKey: idempotencyKey ?? null,
          createdById: actor.id,
        },
      });
      const year = await tx.academicYear.findUniqueOrThrow({
        where: { id: invoice.enrollment.academicYearId },
      });
      const receiptNo = await this.nextReceiptNo(tx, year);
      const receipt = await tx.receipt.create({
        data: { paymentId: payment.id, receiptNo, issuedAt: new Date(), createdById: actor.id },
      });
      const newPaid = paid + dto.amountMinor;
      const newStatus = storedStatusAfterPayment(totalMinor, newPaid);
      await tx.invoice.update({
        where: { id: invoice.id },
        data: { status: newStatus, totalMinor },
      });
      return { payment, receipt, outstandingAfter: outstandingBalance(totalMinor, newPaid) };
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PAYMENT_RECORDED',
      entityType: 'Payment',
      entityId: result.payment.id,
      after: {
        invoiceId: invoice.id,
        invoiceNo: invoice.invoiceNo,
        amountMinor: dto.amountMinor,
        method: dto.method,
        receiptNo: result.receipt.receiptNo,
        outstandingAfter: result.outstandingAfter,
      },
    });
    // Render and store the receipt PDF. Best effort: a failure here never
    // fails the payment — the download path regenerates the PDF on demand.
    try {
      const pdf = await this.receipts.generate(await this.receiptPdfData(result.payment.id));
      const fileId = await this.receipts.store(result.receipt.id, result.receipt.receiptNo, pdf, actor.id);
      await this.prisma.receipt.update({
        where: { id: result.receipt.id },
        data: { pdfFileId: fileId },
      });
    } catch (error) {
      this.logger.error(`Receipt PDF failed for ${result.receipt.receiptNo}: ${String(error)}`);
    }
    return this.toPublicPayment(await this.requirePayment(result.payment.id));
  }

  async listPayments(actor: AuthenticatedUser, query: PaymentQueryDto): Promise<Paginated<PublicPayment>> {
    this.assertFeeManager(actor);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.PaymentWhereInput = {};
    if (query.invoiceId) where.invoiceId = query.invoiceId;
    if (query.method) where.method = query.method;
    if (query.from || query.to) {
      where.paidAt = {
        ...(query.from ? { gte: new Date(`${query.from}T00:00:00.000Z`) } : {}),
        ...(query.to ? { lte: new Date(`${query.to}T23:59:59.999Z`) } : {}),
      };
    }
    if (query.academicYearId) {
      where.invoice = { enrollment: { academicYearId: query.academicYearId } };
    }
    const [rows, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: PAYMENT_INCLUDE,
        orderBy: { paidAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.payment.count({ where }),
    ]);
    return { data: rows.map((p) => this.toPublicPayment(p)), meta: { total, page, pageSize } };
  }

  async getPayment(actor: AuthenticatedUser, id: string): Promise<PublicPayment> {
    const payment = await this.requirePayment(id);
    // Reuse the invoice read rules (teacher own class, student/parent own).
    await this.loadInvoiceForRead(actor, payment.invoiceId);
    return this.toPublicPayment(payment);
  }

  async voidPayment(actor: AuthenticatedUser, id: string, dto: VoidPaymentDto): Promise<PublicPayment> {
    this.assertFeeManager(actor);
    const payment = await this.requirePayment(id);
    if (payment.status === 'VOID') {
      throw new BadRequestException('Payment is already void');
    }
    const invoice = await this.requireInvoice(payment.invoiceId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const voided = await tx.payment.update({
        where: { id },
        data: { status: 'VOID', voidReason: dto.reason, voidedAt: new Date() },
        include: PAYMENT_INCLUDE,
      });
      // Reopen the invoice balance (unless the invoice itself is void).
      if (invoice.status !== 'VOID') {
        const remaining = invoice.payments.filter((p) => p.id !== id);
        const paid = sumPostedPayments(remaining);
        await tx.invoice.update({
          where: { id: invoice.id },
          data: { status: storedStatusAfterPayment(invoice.totalMinor, paid) },
        });
      }
      return voided;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PAYMENT_VOIDED',
      entityType: 'Payment',
      entityId: id,
      before: { amountMinor: payment.amountMinor, method: payment.method, status: 'POSTED' },
      after: { status: 'VOID' },
      reason: dto.reason,
    });
    return this.toPublicPayment(updated);
  }

  // ── Receipts ────────────────────────────────────────────────────────────

  /** Full data for rendering a receipt PDF (single source of truth). */
  private async receiptPdfData(paymentId: string): Promise<ReceiptPdfData> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        receipt: true,
        receivedBy: true,
        invoice: {
          include: {
            enrollment: { include: { student: true, class: true, section: true } },
            items: { orderBy: { createdAt: 'asc' } },
            payments: true,
          },
        },
      },
    });
    if (!payment || !payment.receipt) {
      throw new NotFoundException('Receipt not found');
    }
    const settings = await this.settings.getFull();
    const paidToDate = sumPostedPayments(payment.invoice.payments);
    return {
      schoolName: settings.schoolName,
      receiptNo: payment.receipt.receiptNo,
      issuedAt: payment.receipt.issuedAt,
      studentName: `${payment.invoice.enrollment.student.firstName} ${payment.invoice.enrollment.student.lastName}`,
      admissionNo: payment.invoice.enrollment.student.admissionNo,
      className: `${payment.invoice.enrollment.class.name} — ${payment.invoice.enrollment.section.name}`,
      invoiceNo: payment.invoice.invoiceNo,
      periodLabel: payment.invoice.periodLabel,
      items: payment.invoice.items.map((i) => ({ description: i.description, amountMinor: i.amountMinor })),
      invoiceTotalMinor: payment.invoice.totalMinor,
      paymentAmountMinor: payment.amountMinor,
      paymentMethod: payment.method,
      paymentReference: payment.reference,
      paidAt: payment.paidAt,
      receivedByName: this.personName(payment.receivedBy),
      paidToDateMinor: paidToDate,
      outstandingMinor: outstandingBalance(payment.invoice.totalMinor, paidToDate),
      // Phase 6 — always the school's CURRENT currency, never the invoice's
      // stored currency. Invoices created when the school currency was USD
      // (the Phase 1 placeholder) keep that stored value forever, so a
      // receipt rendered from it showed "$" long after the school switched
      // to PKR. Amounts are minor units of the school's single operating
      // currency, so the current settings currency is the correct one.
      currency: settings.currency,
      receiptFooter: settings.receiptFooter,
      bankName: settings.bankName ?? null,
      accountTitle: settings.accountTitle ?? null,
      bankIban: settings.bankIban ?? null,
    };
  }

  async downloadReceipt(
    actor: AuthenticatedUser,
    receiptId: string,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const receipt = await this.prisma.receipt.findUnique({
      where: { id: receiptId },
      include: { payment: { include: { invoice: { include: INVOICE_INCLUDE } } } },
    });
    if (!receipt) throw new NotFoundException('Receipt not found');
    // Receipts follow the invoice read rules (teacher own class, own child).
    await this.loadInvoiceForRead(actor, receipt.payment.invoiceId);
    let buffer: Buffer | null = null;
    if (receipt.pdfFileId) {
      const file = await this.prisma.fileObject.findUnique({ where: { id: receipt.pdfFileId } });
      if (file) buffer = await this.receipts.readFile(file.storageKey);
    }
    if (!buffer) {
      // Seed data (and any lost file) regenerates on demand, then stores.
      const data = await this.receiptPdfData(receipt.paymentId);
      buffer = await this.receipts.generate(data);
      try {
        const fileId = await this.receipts.store(receipt.id, receipt.receiptNo, buffer, actor.id);
        await this.prisma.receipt.update({ where: { id: receipt.id }, data: { pdfFileId: fileId } });
      } catch (error) {
        this.logger.warn(`Could not store regenerated receipt ${receipt.receiptNo}: ${String(error)}`);
      }
    }
    return { buffer, filename: `${receipt.receiptNo}.pdf` };
  }

  // ── Defaulters ──────────────────────────────────────────────────────────

  async listDefaulters(actor: AuthenticatedUser, query: DefaulterQueryDto): Promise<Paginated<DefaulterRow>> {
    this.assertFeeManager(actor);
    const year = await this.resolveYear(query.academicYearId);
    const today = await this.todayInSchoolTimezone();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    // Overdue invoices first (past due date, outstanding balance).
    const overdueInvoices = await this.prisma.invoice.findMany({
      where: {
        enrollment: {
          academicYearId: year.id,
          ...(query.classId ? { classId: query.classId } : {}),
        },
        status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
        dueDate: { lt: parseDateString(today) },
        deletedAt: null,
      },
      include: {
        enrollment: { include: { student: true, class: true, section: true } },
        payments: true,
      },
    });
    const byStudent = new Map<
      string,
      { row: DefaulterRow; studentId: string }
    >();
    for (const inv of overdueInvoices) {
      const paid = sumPostedPayments(inv.payments);
      const outstanding = outstandingBalance(inv.totalMinor, paid);
      if (outstanding <= 0) continue;
      const studentId = inv.enrollment.studentId;
      const entry = byStudent.get(studentId);
      const due = toDateString(inv.dueDate);
      const days = daysOverdue(due, today);
      if (!entry) {
        byStudent.set(studentId, {
          studentId,
          row: {
            studentId,
            admissionNo: inv.enrollment.student.admissionNo,
            firstName: inv.enrollment.student.firstName,
            lastName: inv.enrollment.student.lastName,
            className: inv.enrollment.class.name,
            sectionName: inv.enrollment.section.name,
            invoiceCount: 1,
            totalOutstandingMinor: 0, // filled below from all invoices
            overdueMinor: outstanding,
            daysOverdue: days,
            guardianWhatsapp: null, // filled below from the primary guardian
          },
        });
      } else {
        entry.row.invoiceCount += 1;
        entry.row.overdueMinor += outstanding;
        entry.row.daysOverdue = Math.max(entry.row.daysOverdue, days);
      }
    }
    // Total outstanding covers ALL non-void invoices (not just overdue ones).
    const studentIds = [...byStudent.keys()];
    if (studentIds.length > 0) {
      const allInvoices = await this.prisma.invoice.findMany({
        where: {
          enrollment: { academicYearId: year.id, studentId: { in: studentIds } },
          status: { not: 'VOID' },
          deletedAt: null,
        },
        include: { payments: true, enrollment: { select: { studentId: true } } },
      });
      const totals = new Map<string, number>();
      for (const inv of allInvoices) {
        const out = outstandingBalance(inv.totalMinor, sumPostedPayments(inv.payments));
        totals.set(inv.enrollment.studentId, (totals.get(inv.enrollment.studentId) ?? 0) + out);
      }
      for (const [studentId, entry] of byStudent) {
        entry.row.totalOutstandingMinor = totals.get(studentId) ?? 0;
      }
    }
    // Primary guardian's WhatsApp (falls back to phone) for fee reminders.
    if (studentIds.length > 0) {
      const links = await this.prisma.studentGuardian.findMany({
        where: { studentId: { in: studentIds } },
        select: {
          studentId: true,
          isPrimary: true,
          guardian: { select: { whatsapp: true, phone: true } },
        },
        orderBy: { isPrimary: 'desc' },
      });
      const waByStudent = new Map<string, string | null>();
      for (const l of links) {
        if (!waByStudent.has(l.studentId)) {
          waByStudent.set(l.studentId, l.guardian.whatsapp ?? l.guardian.phone ?? null);
        }
      }
      for (const [studentId, entry] of byStudent) {
        entry.row.guardianWhatsapp = waByStudent.get(studentId) ?? null;
      }
    }
    const rows = [...byStudent.values()].map((e) => e.row);
    const sortKey = query.sort ?? 'amount';
    const order = query.order ?? 'desc';
    rows.sort((a, b) => {
      const keyA = sortKey === 'amount' ? a.overdueMinor : a.daysOverdue;
      const keyB = sortKey === 'amount' ? b.overdueMinor : b.daysOverdue;
      if (keyA !== keyB) return order === 'desc' ? keyB - keyA : keyA - keyB;
      return a.lastName.localeCompare(b.lastName);
    });
    const total = rows.length;
    return {
      data: rows.slice((page - 1) * pageSize, page * pageSize),
      meta: { total, page, pageSize },
    };
  }

  // ── Collection report ───────────────────────────────────────────────────

  async collectionReport(actor: AuthenticatedUser, query: CollectionReportQueryDto): Promise<CollectionReport> {
    this.assertFeeManager(actor);
    const year = await this.resolveYear(query.academicYearId);
    const today = await this.todayInSchoolTimezone();
    const from = query.from ?? `${today.slice(0, 8)}01`;
    const to = query.to ?? today;
    if (from > to) {
      throw new BadRequestException('from must be on or before to');
    }
    const classFilter = query.classId ? { classId: query.classId } : {};

    // Collected: POSTED payments received in [from, to].
    const payments = await this.prisma.payment.findMany({
      where: {
        status: 'POSTED',
        paidAt: {
          gte: new Date(`${from}T00:00:00.000Z`),
          lte: new Date(`${to}T23:59:59.999Z`),
        },
        invoice: { enrollment: { academicYearId: year.id, ...classFilter } },
      },
      include: { invoice: { include: { enrollment: { include: { class: true } } } } },
    });
    const collectedMinor = payments.reduce((sum, p) => sum + p.amountMinor, 0);

    // Outstanding / overdue are point-in-time (as of today), over all
    // non-void invoices in scope — not limited to the payment window.
    const invoices = await this.prisma.invoice.findMany({
      where: {
        enrollment: { academicYearId: year.id, ...classFilter },
        status: { not: 'VOID' },
        deletedAt: null,
      },
      include: {
        enrollment: { include: { class: true } },
        payments: true,
      },
    });
    let outstandingMinor = 0;
    let overdueMinor = 0;
    let paidInvoiceCount = 0;
    const defaulterStudentIds = new Set<string>();
    const byClassMap = new Map<
      string,
      { classId: string; className: string; level: number; collectedMinor: number; outstandingMinor: number; overdueMinor: number; invoiceCount: number }
    >();
    for (const inv of invoices) {
      const paid = sumPostedPayments(inv.payments);
      const out = outstandingBalance(inv.totalMinor, paid);
      outstandingMinor += out;
      if (out === 0) paidInvoiceCount += 1;
      const isOverdue = out > 0 && toDateString(inv.dueDate) < today;
      if (isOverdue) {
        overdueMinor += out;
        defaulterStudentIds.add(inv.enrollment.studentId);
      }
      const cls = inv.enrollment.class;
      const entry = byClassMap.get(cls.id) ?? {
        classId: cls.id,
        className: cls.name,
        level: cls.level,
        collectedMinor: 0,
        outstandingMinor: 0,
        overdueMinor: 0,
        invoiceCount: 0,
      };
      entry.outstandingMinor += out;
      if (isOverdue) entry.overdueMinor += out;
      entry.invoiceCount += 1;
      byClassMap.set(cls.id, entry);
    }
    for (const p of payments) {
      const cls = p.invoice.enrollment.class;
      const entry = byClassMap.get(cls.id) ?? {
        classId: cls.id,
        className: cls.name,
        level: cls.level,
        collectedMinor: 0,
        outstandingMinor: 0,
        overdueMinor: 0,
        invoiceCount: 0,
      };
      entry.collectedMinor += p.amountMinor;
      byClassMap.set(cls.id, entry);
    }
    const byClass = [...byClassMap.values()]
      .sort((a, b) => a.level - b.level)
      .map(({ classId, className, collectedMinor: c, outstandingMinor: o, overdueMinor: od, invoiceCount }) => ({
        classId,
        className,
        collectedMinor: c,
        outstandingMinor: o,
        overdueMinor: od,
        invoiceCount,
      }));

    const byMethodMap = new Map<string, { method: CollectionReport['byMethod'][number]['method']; collectedMinor: number; paymentCount: number }>();
    const byMonthMap = new Map<string, { month: string; collectedMinor: number; paymentCount: number }>();
    for (const p of payments) {
      const m = byMethodMap.get(p.method) ?? { method: p.method, collectedMinor: 0, paymentCount: 0 };
      m.collectedMinor += p.amountMinor;
      m.paymentCount += 1;
      byMethodMap.set(p.method, m);
      const month = p.paidAt.toISOString().slice(0, 7);
      const mo = byMonthMap.get(month) ?? { month, collectedMinor: 0, paymentCount: 0 };
      mo.collectedMinor += p.amountMinor;
      mo.paymentCount += 1;
      byMonthMap.set(month, mo);
    }
    return {
      from,
      to,
      academicYearId: year.id,
      totals: {
        collectedMinor,
        outstandingMinor,
        overdueMinor,
        invoiceCount: invoices.length,
        paidInvoiceCount,
        defaulterCount: defaulterStudentIds.size,
      },
      byClass,
      byMethod: [...byMethodMap.values()].sort((a, b) => b.collectedMinor - a.collectedMinor),
      byMonth: [...byMonthMap.values()].sort((a, b) => a.month.localeCompare(b.month)),
    };
  }

  async exportCollectionReport(
    actor: AuthenticatedUser,
    query: CollectionReportQueryDto,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    const report = await this.collectionReport(actor, query);
    const rows: (string | number)[][] = [
      [`Collection report — ${report.from} to ${report.to}`],
      [],
      ['Totals'],
      ['Collected', report.totals.collectedMinor / 100],
      ['Outstanding', report.totals.outstandingMinor / 100],
      ['Overdue', report.totals.overdueMinor / 100],
      ['Invoices', report.totals.invoiceCount],
      ['Paid invoices', report.totals.paidInvoiceCount],
      ['Defaulters', report.totals.defaulterCount],
      [],
      ['By class'],
      ['Class', 'Collected', 'Outstanding', 'Overdue', 'Invoices'],
      ...report.byClass.map((c) => [
        c.className,
        c.collectedMinor / 100,
        c.outstandingMinor / 100,
        c.overdueMinor / 100,
        c.invoiceCount,
      ]),
      [],
      ['By payment method'],
      ['Method', 'Collected', 'Payments'],
      ...report.byMethod.map((m) => [m.method, m.collectedMinor / 100, m.paymentCount]),
      [],
      ['By month'],
      ['Month', 'Collected', 'Payments'],
      ...report.byMonth.map((m) => [m.month, m.collectedMinor / 100, m.paymentCount]),
    ];
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(workbook, sheet, 'Collection report');
    const normalized = query.format === 'csv' ? 'csv' : 'xlsx';
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: normalized }) as Buffer;
    return {
      filename: `collection-report-${report.from}-to-${report.to}.${normalized}`,
      buffer,
      contentType:
        normalized === 'csv'
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }
}
