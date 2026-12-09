import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { FeesService } from './fees.service';
import {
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

const STAFF = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'] as const;
const ALL_ROLES = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER', 'STUDENT', 'PARENT'] as const;

@ApiTags('Fees')
@ApiBearerAuth()
@Controller('fees')
@UseGuards(RolesGuard)
export class FeesController {
  constructor(private readonly fees: FeesService) {}

  // ── Fee structures ──────────────────────────────────────────────────────

  @Post('structures')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Create a fee structure for a class (one per class per year)' })
  async createStructure(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateFeeStructureDto) {
    return this.fees.createStructure(user, dto);
  }

  @Get('structures')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'List fee structures (optionally for one class)' })
  async listStructures(
    @CurrentUser() user: AuthenticatedUser,
    @Query('academicYearId') academicYearId?: string,
    @Query('classId') classId?: string,
  ) {
    return this.fees.listStructures(user, academicYearId, classId);
  }

  @Get('structures/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'One fee structure with its components' })
  async getStructure(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.fees.getStructure(user, id);
  }

  @Patch('structures/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Update a fee structure (issued invoices keep their copied lines)' })
  async updateStructure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateFeeStructureDto,
  ) {
    return this.fees.updateStructure(user, id, dto);
  }

  @Delete('structures/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Soft-delete a fee structure (blocked when invoices exist)' })
  async deleteStructure(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.fees.deleteStructure(user, id);
  }

  // ── Discounts / scholarships ────────────────────────────────────────────

  @Post('discounts')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Create a discount / scholarship for a student' })
  async createDiscount(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateDiscountDto) {
    return this.fees.createDiscount(user, dto);
  }

  @Get('discounts')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'List discounts / scholarships (optionally for one student)' })
  async listDiscounts(@CurrentUser() user: AuthenticatedUser, @Query() query: DiscountQueryDto) {
    return this.fees.listDiscounts(user, query);
  }

  @Get('discounts/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'One discount / scholarship' })
  async getDiscount(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.fees.getDiscount(user, id);
  }

  @Patch('discounts/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Update a discount / scholarship' })
  async updateDiscount(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateDiscountDto,
  ) {
    return this.fees.updateDiscount(user, id, dto);
  }

  @Delete('discounts/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Soft-delete a discount / scholarship' })
  async deleteDiscount(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.fees.deleteDiscount(user, id);
  }

  // ── Late-fine rules ─────────────────────────────────────────────────────

  @Post('late-fine-rules')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Create a late-fine rule (activating one deactivates the others)' })
  async createLateFineRule(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateLateFineRuleDto) {
    return this.fees.createLateFineRule(user, dto);
  }

  @Get('late-fine-rules')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'List late-fine rules' })
  async listLateFineRules(@CurrentUser() user: AuthenticatedUser) {
    return this.fees.listLateFineRules(user);
  }

  @Patch('late-fine-rules/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Update a late-fine rule' })
  async updateLateFineRule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateLateFineRuleDto,
  ) {
    return this.fees.updateLateFineRule(user, id, dto);
  }

  @Delete('late-fine-rules/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Soft-delete a late-fine rule (the active rule cannot be deleted)' })
  async deleteLateFineRule(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.fees.deleteLateFineRule(user, id);
  }

  // ── Invoices ────────────────────────────────────────────────────────────
  // NOTE: static 'generate' / 'apply-late-fines' routes are declared
  // before the ':id' routes — Express matches in registration order.

  @Post('invoices/generate')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Generate monthly invoices for a class or the whole school (idempotent)' })
  async generateInvoices(@CurrentUser() user: AuthenticatedUser, @Body() dto: GenerateInvoicesDto) {
    return this.fees.generateInvoices(user, dto);
  }

  @Post('invoices/apply-late-fines')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Materialise late fines on overdue invoices (idempotent)' })
  async applyLateFines(@CurrentUser() user: AuthenticatedUser, @Body() dto: ApplyLateFinesDto) {
    return this.fees.applyLateFines(user, dto);
  }

  @Get('invoices')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'List invoices (scoped: teachers see own classes, students/parents own only)' })
  async listInvoices(@CurrentUser() user: AuthenticatedUser, @Query() query: InvoiceQueryDto) {
    return this.fees.listInvoices(user, query);
  }

  @Get('invoices/:id')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'One invoice with line items, payments and derived balance' })
  async getInvoice(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.fees.getInvoice(user, id);
  }

  @Post('invoices/:id/void')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Void an invoice (payments stay, marked against the voided invoice)' })
  async voidInvoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VoidInvoiceDto,
  ) {
    return this.fees.voidInvoice(user, id, dto);
  }

  @Post('invoices/:id/items')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Add a line item to an unpaid invoice (e.g. an optional component)' })
  async addInvoiceItem(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AddInvoiceItemDto,
  ) {
    return this.fees.addInvoiceItem(user, id, dto);
  }

  // ── Payments ────────────────────────────────────────────────────────────

  @Post('payments')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Record a payment (partial allowed; overpayment is rejected). Idempotency-Key supported.' })
  async recordPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RecordPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.fees.recordPayment(user, dto, idempotencyKey);
  }

  @Get('payments')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'List payments (staff only; students/parents see payments on their invoices)' })
  async listPayments(@CurrentUser() user: AuthenticatedUser, @Query() query: PaymentQueryDto) {
    return this.fees.listPayments(user, query);
  }

  @Get('payments/:id')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'One payment with its receipt' })
  async getPayment(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.fees.getPayment(user, id);
  }

  @Post('payments/:id/void')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Void a payment (reopens the invoice balance; the receipt stays as history)' })
  async voidPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VoidPaymentDto,
  ) {
    return this.fees.voidPayment(user, id, dto);
  }

  // ── Receipts ────────────────────────────────────────────────────────────

  @Get('receipts/:id/download')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'Download a receipt as a real PDF (generated on demand when missing)' })
  async downloadReceipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const result = await this.fees.downloadReceipt(user, id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }

  // ── Defaulters & reports ────────────────────────────────────────────────

  @Get('defaulters')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Students with overdue outstanding balances (sortable by amount / days overdue)' })
  async listDefaulters(@CurrentUser() user: AuthenticatedUser, @Query() query: DefaulterQueryDto) {
    return this.fees.listDefaulters(user, query);
  }

  @Get('reports/collections')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Collection report: totals plus by-class, by-method and by-month breakdowns' })
  async collectionReport(@CurrentUser() user: AuthenticatedUser, @Query() query: CollectionReportQueryDto) {
    return this.fees.collectionReport(user, query);
  }

  @Get('reports/collections/export')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Export the collection report as Excel (.xlsx) or CSV (?format=csv)' })
  async exportCollectionReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CollectionReportQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.fees.exportCollectionReport(user, query);
    res.set({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }
}
