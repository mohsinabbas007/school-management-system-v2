import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  PayrollReport,
  PayslipRow,
  PublicPayrollPayment,
  PublicPayrollRun,
  PublicPayrollRunDetail,
  PublicPayslip,
} from '@sms/shared';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { StudentsService } from '../students/students.service';
import { SettingsService } from '../settings/settings.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import { toDateString } from '../attendance/attendance.service';
import { TeachersService } from './teachers.service';
import { PayslipPdfService } from './payslip-pdf.service';
import { computePayslip } from './teachers.payroll';
import type {
  GeneratePayrollDto,
  RecordPayrollPaymentDto,
  VoidPayrollPaymentDto,
} from './dto/teachers.dto';

type SkippedTeacher = {
  staffProfileId: string;
  employeeNo: string;
  firstName: string;
  lastName: string;
  reason: string;
};

/**
 * Payroll (Module 6, architecture §10): monthly runs, payslips, payments
 * and salary-slip PDFs.
 *
 * Lifecycle: DRAFT → APPROVED → PAID.
 * - Generating for a month that already has a run returns the existing
 *   run (idempotent) — payslips are never duplicated.
 * - APPROVED freezes the amounts (payments may be recorded). Approving
 *   is Admin-only; the Accountant generates and records payments.
 * - A run becomes PAID automatically when every payslip is fully paid.
 *   A PAID run is immutable; corrections are adjustment components in
 *   the next run's salary structures.
 * - A DRAFT run can be deleted (advance balances are restored). An
 *   APPROVED run with no payments yet can be reopened to DRAFT.
 * - Payments may be partial; overpayment is rejected. A payment can be
 *   voided (reopening the balance) only while its run is APPROVED.
 */
@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly settings: SettingsService,
    private readonly teachers: TeachersService,
    private readonly payslipPdf: PayslipPdfService,
  ) {}

  // ── Runs ────────────────────────────────────────────────────────────────

  async generateRun(
    actor: AuthenticatedUser,
    dto: GeneratePayrollDto,
  ): Promise<{ run: PublicPayrollRunDetail; created: boolean }> {
    const year = await this.resolveAcademicYear(dto.academicYearId, dto.year, dto.month);
    const existing = await this.prisma.payrollRun.findUnique({
      where: { academicYearId_month_year: { academicYearId: year.id, month: dto.month, year: dto.year } },
    });
    if (existing) {
      return { run: await this.runDetail(existing.id), created: false };
    }

    const monthStart = new Date(Date.UTC(dto.year, dto.month - 1, 1));
    const profiles = await this.prisma.staffProfile.findMany({
      where: { deletedAt: null, status: { in: ['ACTIVE', 'ON_LEAVE'] } },
      include: { user: { select: { firstName: true, lastName: true } } },
      orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }],
    });

    // Compute every payslip before writing anything, so a bad structure
    // fails the whole generation instead of half-creating a run.
    const computed: {
      profileId: string;
      computation: ReturnType<typeof computePayslip>;
    }[] = [];
    const skipped: SkippedTeacher[] = [];
    for (const profile of profiles) {
      const structure = await this.teachers.currentSalaryStructure(profile.id, monthStart);
      if (!structure) {
        skipped.push({
          staffProfileId: profile.id,
          employeeNo: profile.employeeNo,
          firstName: profile.user.firstName,
          lastName: profile.user.lastName,
          reason: 'No salary structure in force on the 1st of the month',
        });
        continue;
      }
      const advances = await this.prisma.salaryAdvance.findMany({
        where: { staffProfileId: profile.id, status: 'ACTIVE' },
        orderBy: { requestedAt: 'asc' },
      });
      computed.push({
        profileId: profile.id,
        computation: computePayslip(
          structure.baseMinor,
          structure.components.map((c) => ({
            name: c.name,
            type: c.type,
            amountMinor: c.amountMinor,
            percentOfBase: c.percentOfBase,
          })),
          advances.map((a) => ({
            id: a.id,
            balanceMinor: a.balanceMinor,
            recoveryPerMonthMinor: a.recoveryPerMonthMinor,
          })),
        ),
      });
    }

    const startYear = year.name.slice(0, 4);
    const run = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payrollRun.create({
        data: {
          academicYearId: year.id,
          month: dto.month,
          year: dto.year,
          skipped: skipped as unknown as Prisma.InputJsonValue,
          createdById: actor.id,
        },
      });
      for (const item of computed) {
        const slipNo = await this.nextSlipNo(tx, year.id, startYear);
        await tx.payslip.create({
          data: {
            runId: created.id,
            staffProfileId: item.profileId,
            slipNo,
            grossMinor: item.computation.grossMinor,
            deductionsMinor: item.computation.deductionsMinor,
            advanceRecoveredMinor: item.computation.advanceRecoveredMinor,
            netMinor: item.computation.netMinor,
            breakdown: {
              baseMinor: item.computation.baseMinor,
              allowances: item.computation.allowances,
              deductions: item.computation.deductions,
            } as unknown as Prisma.InputJsonValue,
            advanceBreakdown: item.computation.advanceBreakdown as unknown as Prisma.InputJsonValue,
            createdById: actor.id,
          },
        });
        // Reserve the advance recovery: decrement the balance now, so the
        // money is never recovered twice. Deleting the (DRAFT) run
        // restores it (see deleteRun).
        for (const recovery of item.computation.advanceBreakdown) {
          const advance = await tx.salaryAdvance.findUniqueOrThrow({
            where: { id: recovery.advanceId },
          });
          const newBalance = advance.balanceMinor - recovery.recoveredMinor;
          await tx.salaryAdvance.update({
            where: { id: advance.id },
            data: {
              balanceMinor: newBalance,
              ...(newBalance <= 0
                ? { status: 'RECOVERED', recoveredAt: new Date() }
                : {}),
            },
          });
        }
      }
      return created;
    });

    await this.audit.write({
      actorId: actor.id,
      action: 'PAYROLL_RUN_GENERATED',
      entityType: 'PayrollRun',
      entityId: run.id,
      after: { month: dto.month, year: dto.year, payslips: computed.length, skipped: skipped.length },
    });
    return { run: await this.runDetail(run.id), created: true };
  }

  async listRuns(
    actor: AuthenticatedUser,
    query: { academicYearId?: string; year?: number; page?: number; pageSize?: number },
  ): Promise<{ data: PublicPayrollRun[]; meta: { total: number; page: number; pageSize: number } }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.PayrollRunWhereInput = {};
    if (query.academicYearId) where.academicYearId = query.academicYearId;
    if (query.year) where.year = query.year;
    const [rows, total] = await Promise.all([
      this.prisma.payrollRun.findMany({
        where,
        include: {
          academicYear: { select: { name: true } },
          approvedBy: { select: { firstName: true, lastName: true } },
          payslips: {
            include: { payments: { where: { status: 'POSTED' }, select: { amountMinor: true } } },
          },
        },
        orderBy: [{ year: 'desc' }, { month: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.payrollRun.count({ where }),
    ]);
    return { data: rows.map((r) => this.toPublicRun(r)), meta: { total, page, pageSize } };
  }

  async getRun(actor: AuthenticatedUser, runId: string): Promise<PublicPayrollRunDetail> {
    return this.runDetail(runId);
  }

  async approveRun(actor: AuthenticatedUser, runId: string): Promise<PublicPayrollRunDetail> {
    if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only Super Admin and Admin approve payroll runs');
    }
    const run = await this.requireRun(runId);
    if (run.status !== 'DRAFT') {
      throw new BadRequestException(`Only a draft run can be approved (status is ${run.status})`);
    }
    await this.prisma.payrollRun.update({
      where: { id: run.id },
      data: { status: 'APPROVED', approvedById: actor.id, approvedAt: new Date() },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PAYROLL_RUN_APPROVED',
      entityType: 'PayrollRun',
      entityId: run.id,
      before: { status: 'DRAFT' },
      after: { status: 'APPROVED' },
    });
    return this.runDetail(run.id);
  }

  async reopenRun(actor: AuthenticatedUser, runId: string): Promise<PublicPayrollRunDetail> {
    if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only Super Admin and Admin reopen payroll runs');
    }
    const run = await this.requireRun(runId);
    if (run.status !== 'APPROVED') {
      throw new BadRequestException(`Only an approved run can be reopened (status is ${run.status})`);
    }
    const paidCount = await this.prisma.payrollPayment.count({
      where: { payslip: { runId: run.id }, status: 'POSTED' },
    });
    if (paidCount > 0) {
      throw new BadRequestException('A run with recorded payments cannot be reopened');
    }
    await this.prisma.payrollRun.update({
      where: { id: run.id },
      data: { status: 'DRAFT', approvedById: null, approvedAt: null },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PAYROLL_RUN_REOPENED',
      entityType: 'PayrollRun',
      entityId: run.id,
      before: { status: 'APPROVED' },
      after: { status: 'DRAFT' },
    });
    return this.runDetail(run.id);
  }

  async deleteRun(actor: AuthenticatedUser, runId: string): Promise<void> {
    const run = await this.requireRun(runId);
    if (run.status !== 'DRAFT') {
      throw new BadRequestException(`Only a draft run can be deleted (status is ${run.status})`);
    }
    const payslips = await this.prisma.payslip.findMany({ where: { runId: run.id } });
    await this.prisma.$transaction(async (tx) => {
      // Restore the advance balances this run reserved. Advances that
      // were cancelled after generation stay cancelled.
      for (const payslip of payslips) {
        const breakdown = (payslip.advanceBreakdown as { advanceId: string; recoveredMinor: number }[]) ?? [];
        for (const recovery of breakdown) {
          const advance = await tx.salaryAdvance.findUnique({ where: { id: recovery.advanceId } });
          if (!advance || advance.status === 'CANCELLED') continue;
          await tx.salaryAdvance.update({
            where: { id: advance.id },
            data: {
              balanceMinor: advance.balanceMinor + recovery.recoveredMinor,
              status: 'ACTIVE',
              recoveredAt: null,
            },
          });
        }
      }
      await tx.payrollRun.delete({ where: { id: run.id } });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PAYROLL_RUN_DELETED',
      entityType: 'PayrollRun',
      entityId: run.id,
      before: { month: run.month, year: run.year, status: run.status },
    });
  }

  // ── Payslips & payments ────────────────────────────────────────────────

  async getPayslip(
    actor: AuthenticatedUser,
    payslipId: string,
  ): Promise<{ payslip: PublicPayslip; payments: PublicPayrollPayment[] }> {
    const payslip = await this.requirePayslip(payslipId);
    await this.assertCanReadPayslip(actor, payslip);
    return {
      payslip: await this.toPublicPayslip(payslip),
      payments: payslip.payments.map((p) => ({
        id: p.id,
        payslipId: p.payslipId,
        amountMinor: p.amountMinor,
        method: p.method,
        reference: p.reference,
        paidAt: p.paidAt.toISOString(),
        receivedByName: p.receivedBy
          ? `${p.receivedBy.firstName} ${p.receivedBy.lastName}`
          : null,
        status: p.status,
        voidReason: p.voidReason,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  }

  async recordPayment(
    actor: AuthenticatedUser,
    payslipId: string,
    dto: RecordPayrollPaymentDto,
    idempotencyKey?: string,
  ): Promise<{ payslip: PublicPayslip; payment: PublicPayrollPayment }> {
    if (idempotencyKey) {
      const replay = await this.prisma.payrollPayment.findUnique({
        where: { idempotencyKey },
        include: { payslip: true },
      });
      if (replay) {
        const payslip = await this.requirePayslip(replay.payslipId);
        return {
          payslip: await this.toPublicPayslip(payslip),
          payment: await this.toPublicPayment(replay),
        };
      }
    }
    const payslip = await this.requirePayslip(payslipId);
    const run = await this.requireRun(payslip.runId);
    if (run.status !== 'APPROVED') {
      throw new BadRequestException(
        `Payments can only be recorded on an approved run (status is ${run.status})`,
      );
    }
    if (payslip.status === 'PAID') {
      throw new BadRequestException('This payslip is already fully paid');
    }
    const paidMinor = payslip.payments
      .filter((p) => p.status === 'POSTED')
      .reduce((sum, p) => sum + p.amountMinor, 0);
    const outstanding = payslip.netMinor - paidMinor;
    if (dto.amountMinor > outstanding) {
      const settings = await this.settings.getFull();
      throw new BadRequestException(
        `Payment of ${dto.amountMinor} exceeds the outstanding balance of ${outstanding} (${settings.currency})`,
      );
    }
    const paidAt = dto.paidAt ? new Date(`${dto.paidAt}T00:00:00.000Z`) : new Date();
    const payment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.payrollPayment.create({
        data: {
          payslipId: payslip.id,
          amountMinor: dto.amountMinor,
          method: dto.method,
          reference: dto.reference?.trim() || null,
          paidAt,
          receivedById: actor.id,
          idempotencyKey: idempotencyKey ?? null,
          createdById: actor.id,
        },
      });
      const newPaid = paidMinor + dto.amountMinor;
      await tx.payslip.update({
        where: { id: payslip.id },
        data: {
          status: newPaid >= payslip.netMinor ? 'PAID' : 'PARTIAL',
          paidAt: newPaid >= payslip.netMinor ? paidAt : null,
        },
      });
      return created;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PAYROLL_PAYMENT_RECORDED',
      entityType: 'PayrollPayment',
      entityId: payment.id,
      after: { payslipId: payslip.id, amountMinor: dto.amountMinor, method: dto.method },
    });
    // A run whose every payslip is now paid becomes PAID (immutable).
    await this.maybeCompleteRun(run.id);
    const updated = await this.requirePayslip(payslip.id);
    return {
      payslip: await this.toPublicPayslip(updated),
      payment: await this.toPublicPayment(payment),
    };
  }

  async voidPayment(
    actor: AuthenticatedUser,
    paymentId: string,
    dto: VoidPayrollPaymentDto,
  ): Promise<{ payslip: PublicPayslip; payment: PublicPayrollPayment }> {
    const payment = await this.prisma.payrollPayment.findUnique({
      where: { id: paymentId },
      include: { payslip: true },
    });
    if (!payment) throw new NotFoundException('Payment not found');
    if (payment.status !== 'POSTED') {
      throw new BadRequestException(`Only a posted payment can be voided (status is ${payment.status})`);
    }
    const run = await this.requireRun(payment.payslip.runId);
    if (run.status !== 'APPROVED') {
      throw new BadRequestException(
        `Payments can only be voided while the run is approved (status is ${run.status})`,
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const voided = await tx.payrollPayment.update({
        where: { id: payment.id },
        data: { status: 'VOID', voidReason: dto.reason.trim(), voidedAt: new Date() },
      });
      const payslip = await tx.payslip.findUniqueOrThrow({
        where: { id: payment.payslipId },
        include: { payments: { where: { status: 'POSTED' }, select: { amountMinor: true } } },
      });
      const paidMinor = payslip.payments.reduce((sum, p) => sum + p.amountMinor, 0);
      await tx.payslip.update({
        where: { id: payslip.id },
        data: {
          status: paidMinor <= 0 ? 'UNPAID' : paidMinor >= payslip.netMinor ? 'PAID' : 'PARTIAL',
          paidAt: paidMinor >= payslip.netMinor ? payslip.paidAt : null,
        },
      });
      return voided;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'PAYROLL_PAYMENT_VOIDED',
      entityType: 'PayrollPayment',
      entityId: payment.id,
      before: { status: 'POSTED', amountMinor: payment.amountMinor },
      after: { status: 'VOID' },
      reason: dto.reason.trim(),
    });
    const payslip = await this.requirePayslip(payment.payslipId);
    return {
      payslip: await this.toPublicPayslip(payslip),
      payment: await this.toPublicPayment(updated),
    };
  }

  async downloadPayslipPdf(
    actor: AuthenticatedUser,
    payslipId: string,
  ): Promise<{ filename: string; buffer: Buffer; contentType: string }> {
    const payslip = await this.requirePayslip(payslipId);
    await this.assertCanReadPayslip(actor, payslip);
    const detail = await this.toPublicPayslip(payslip);
    const settings = await this.settings.getFull();
    let buffer: Buffer | null = null;
    if (payslip.pdfFileId) {
      const file = await this.prisma.fileObject.findUnique({ where: { id: payslip.pdfFileId } });
      if (file) buffer = await this.payslipPdf.readFile(file.storageKey);
    }
    if (!buffer) {
      buffer = await this.payslipPdf.generate({
        schoolName: settings.schoolName,
        slipNo: payslip.slipNo,
        month: detail.month,
        year: detail.year,
        teacherName: `${detail.firstName} ${detail.lastName}`,
        employeeNo: detail.employeeNo,
        designation: detail.designation,
        baseMinor: detail.baseMinor,
        allowances: detail.allowances,
        deductions: detail.deductions,
        grossMinor: payslip.grossMinor,
        deductionsMinor: payslip.deductionsMinor,
        advanceRecoveredMinor: payslip.advanceRecoveredMinor,
        netMinor: payslip.netMinor,
        paidMinor: detail.paidMinor,
        outstandingMinor: detail.outstandingMinor,
        status: payslip.status,
        paidAt: payslip.paidAt,
        currency: settings.currency,
        receiptFooter: settings.receiptFooter,
      });
      const fileId = await this.payslipPdf.store(payslip.id, payslip.slipNo, buffer, actor.id);
      await this.prisma.payslip.update({ where: { id: payslip.id }, data: { pdfFileId: fileId } });
    }
    return { filename: `${payslip.slipNo}.pdf`, buffer, contentType: 'application/pdf' };
  }

  async monthlyReport(
    actor: AuthenticatedUser,
    month: number,
    year: number,
    academicYearId?: string,
  ): Promise<PayrollReport> {
    const resolvedYear = await this.resolveAcademicYear(academicYearId, year, month);
    const runs = await this.prisma.payrollRun.findMany({
      where: { academicYearId: resolvedYear.id, month, year },
      include: {
        payslips: {
          include: { payments: { where: { status: 'POSTED' }, select: { amountMinor: true } } },
        },
      },
    });
    let grossMinor = 0;
    let deductionsMinor = 0;
    let advanceRecoveredMinor = 0;
    let netMinor = 0;
    let paidMinor = 0;
    let payslipCount = 0;
    let paidCount = 0;
    let partialCount = 0;
    let unpaidCount = 0;
    for (const run of runs) {
      for (const payslip of run.payslips) {
        payslipCount += 1;
        grossMinor += payslip.grossMinor;
        deductionsMinor += payslip.deductionsMinor;
        advanceRecoveredMinor += payslip.advanceRecoveredMinor;
        netMinor += payslip.netMinor;
        const paid = payslip.payments.reduce((sum, p) => sum + p.amountMinor, 0);
        paidMinor += paid;
        if (payslip.status === 'PAID') paidCount += 1;
        else if (payslip.status === 'PARTIAL') partialCount += 1;
        else unpaidCount += 1;
      }
    }
    const advances = await this.prisma.salaryAdvance.findMany({
      where: { status: 'ACTIVE' },
      select: { balanceMinor: true },
    });
    return {
      month,
      year,
      academicYearId: resolvedYear.id,
      runs: runs.map((r) => ({ runId: r.id, status: r.status })),
      grossMinor,
      deductionsMinor,
      advanceRecoveredMinor,
      netMinor,
      paidMinor,
      outstandingMinor: netMinor - paidMinor,
      payslipCount,
      paidCount,
      partialCount,
      unpaidCount,
      advancesOutstandingMinor: advances.reduce((sum, a) => sum + a.balanceMinor, 0),
      activeAdvanceCount: advances.length,
    };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private async requireRun(runId: string) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Payroll run not found');
    return run;
  }

  private async requirePayslip(payslipId: string) {
    const payslip = await this.prisma.payslip.findUnique({
      where: { id: payslipId },
      include: {
        run: { select: { id: true, month: true, year: true, status: true } },
        staffProfile: {
          include: { user: { select: { firstName: true, lastName: true } } },
        },
        payments: {
          include: { receivedBy: { select: { firstName: true, lastName: true } } },
          orderBy: { paidAt: 'desc' },
        },
      },
    });
    if (!payslip) throw new NotFoundException('Payslip not found');
    return payslip;
  }

  private async assertCanReadPayslip(
    actor: AuthenticatedUser,
    payslip: { staffProfileId: string },
  ): Promise<void> {
    if (
      actor.role === 'SUPER_ADMIN' ||
      actor.role === 'ADMIN' ||
      actor.role === 'ACCOUNTANT'
    ) {
      return;
    }
    if (actor.role === 'TEACHER') {
      const ownId = await this.teachers.ownProfileId(actor);
      if (ownId === payslip.staffProfileId) return;
    }
    throw new NotFoundException('Payslip not found');
  }

  private async resolveAcademicYear(academicYearId: string | undefined, year: number, month: number) {
    if (academicYearId) {
      const found = await this.prisma.academicYear.findUnique({ where: { id: academicYearId } });
      if (!found) throw new NotFoundException('Academic year not found');
      return found;
    }
    const firstOfMonth = new Date(Date.UTC(year, month - 1, 1));
    const containing = await this.prisma.academicYear.findFirst({
      where: { startDate: { lte: firstOfMonth }, endDate: { gte: firstOfMonth } },
    });
    if (containing) return containing;
    return this.students.currentAcademicYear();
  }

  /** Next sequential slip number for an academic year: SLP-<startYear>-NNNN. */
  private async nextSlipNo(
    tx: Prisma.TransactionClient,
    academicYearId: string,
    startYear: string,
  ): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(202608)`;
    const last = await tx.payslip.findFirst({
      where: { run: { academicYearId } },
      orderBy: { slipNo: 'desc' },
      select: { slipNo: true },
    });
    let max = 0;
    if (last) {
      const n = Number.parseInt(last.slipNo.split('-').pop() ?? '', 10);
      if (Number.isFinite(n)) max = n;
    }
    return `SLP-${startYear}-${String(max + 1).padStart(4, '0')}`;
  }

  /** A run whose every payslip is fully paid becomes PAID (immutable). */
  private async maybeCompleteRun(runId: string): Promise<void> {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: runId },
      include: { payslips: { select: { status: true } } },
    });
    if (!run || run.status !== 'APPROVED') return;
    if (run.payslips.length > 0 && run.payslips.every((p) => p.status === 'PAID')) {
      await this.prisma.payrollRun.update({ where: { id: runId }, data: { status: 'PAID' } });
    }
  }

  private async runDetail(runId: string): Promise<PublicPayrollRunDetail> {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: runId },
      include: {
        academicYear: { select: { name: true } },
        approvedBy: { select: { firstName: true, lastName: true } },
        payslips: {
          include: {
            staffProfile: {
              include: { user: { select: { firstName: true, lastName: true } } },
            },
            payments: { where: { status: 'POSTED' }, select: { amountMinor: true } },
          },
          orderBy: [{ staffProfile: { user: { lastName: 'asc' } } }],
        },
      },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    const base = this.toPublicRun({
      ...run,
      payslips: run.payslips.map((p) => ({
        ...p,
        payments: p.payments,
      })),
    });
    const payslips: PayslipRow[] = run.payslips.map((p) => {
      const paidMinor = p.payments.reduce((sum, pay) => sum + pay.amountMinor, 0);
      return {
        id: p.id,
        slipNo: p.slipNo,
        staffProfileId: p.staffProfileId,
        employeeNo: p.staffProfile.employeeNo,
        firstName: p.staffProfile.user.firstName,
        lastName: p.staffProfile.user.lastName,
        designation: p.staffProfile.designation,
        grossMinor: p.grossMinor,
        deductionsMinor: p.deductionsMinor,
        advanceRecoveredMinor: p.advanceRecoveredMinor,
        netMinor: p.netMinor,
        paidMinor,
        outstandingMinor: p.netMinor - paidMinor,
        status: p.status,
        paidAt: p.paidAt ? p.paidAt.toISOString() : null,
      };
    });
    return {
      ...base,
      payslips,
      skipped: (run.skipped as SkippedTeacher[]) ?? [],
    };
  }

  private toPublicRun(row: {
    id: string;
    academicYearId: string;
    month: number;
    year: number;
    status: 'DRAFT' | 'APPROVED' | 'PAID';
    approvedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    academicYear: { name: string };
    approvedBy: { firstName: string; lastName: string } | null;
    payslips: {
      grossMinor: number;
      deductionsMinor: number;
      advanceRecoveredMinor: number;
      netMinor: number;
      payments: { amountMinor: number }[];
    }[];
  }): PublicPayrollRun {
    const grossMinor = row.payslips.reduce((s, p) => s + p.grossMinor, 0);
    const deductionsMinor = row.payslips.reduce((s, p) => s + p.deductionsMinor, 0);
    const advanceRecoveredMinor = row.payslips.reduce((s, p) => s + p.advanceRecoveredMinor, 0);
    const netMinor = row.payslips.reduce((s, p) => s + p.netMinor, 0);
    const paidMinor = row.payslips.reduce(
      (s, p) => s + p.payments.reduce((t, pay) => t + pay.amountMinor, 0),
      0,
    );
    return {
      id: row.id,
      academicYearId: row.academicYearId,
      academicYearName: row.academicYear.name,
      month: row.month,
      year: row.year,
      status: row.status,
      approvedByName: row.approvedBy
        ? `${row.approvedBy.firstName} ${row.approvedBy.lastName}`
        : null,
      approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
      payslipCount: row.payslips.length,
      grossMinor,
      deductionsMinor,
      advanceRecoveredMinor,
      netMinor,
      paidMinor,
      outstandingMinor: netMinor - paidMinor,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async toPublicPayslip(
    payslip: Awaited<ReturnType<PayrollService['requirePayslip']>>,
  ): Promise<PublicPayslip> {
    return this.teachers.toPublicPayslip({
      id: payslip.id,
      runId: payslip.runId,
      staffProfileId: payslip.staffProfileId,
      slipNo: payslip.slipNo,
      grossMinor: payslip.grossMinor,
      deductionsMinor: payslip.deductionsMinor,
      advanceRecoveredMinor: payslip.advanceRecoveredMinor,
      netMinor: payslip.netMinor,
      breakdown: payslip.breakdown,
      advanceBreakdown: payslip.advanceBreakdown,
      status: payslip.status,
      paidAt: payslip.paidAt,
      createdAt: payslip.createdAt,
      run: payslip.run,
      staffProfile: payslip.staffProfile,
      payments: payslip.payments.filter((p) => p.status === 'POSTED'),
    });
  }

  private async toPublicPayment(payment: {
    id: string;
    payslipId: string;
    amountMinor: number;
    method: 'CASH' | 'CARD' | 'BANK' | 'ONLINE';
    reference: string | null;
    paidAt: Date;
    status: 'POSTED' | 'VOID';
    voidReason: string | null;
    createdAt: Date;
    receivedById: string;
  }): Promise<PublicPayrollPayment> {
    const receivedBy = await this.prisma.user.findUnique({
      where: { id: payment.receivedById },
      select: { firstName: true, lastName: true },
    });
    return {
      id: payment.id,
      payslipId: payment.payslipId,
      amountMinor: payment.amountMinor,
      method: payment.method,
      reference: payment.reference,
      paidAt: payment.paidAt.toISOString(),
      receivedByName: receivedBy ? `${receivedBy.firstName} ${receivedBy.lastName}` : null,
      status: payment.status,
      voidReason: payment.voidReason,
      createdAt: payment.createdAt.toISOString(),
    };
  }
}
