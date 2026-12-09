import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ALLOWED_RECEIPT_MIME_TYPES, ExpensesService } from './expenses.service';
import {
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

const STAFF = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'] as const;
const RECORDERS = ['SUPER_ADMIN', 'ACCOUNTANT'] as const;
const APPROVERS = ['SUPER_ADMIN', 'ADMIN'] as const;

@ApiTags('Expenses')
@ApiBearerAuth()
@Controller('expenses')
@UseGuards(RolesGuard)
export class ExpensesController {
  constructor(private readonly expenses: ExpensesService) {}

  // ── Categories ──────────────────────────────────────────────────────────

  @Post('categories')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Create an expense category' })
  async createCategory(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateExpenseCategoryDto) {
    return this.expenses.createCategory(user, dto);
  }

  @Get('categories')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'List expense categories with usage totals' })
  async listCategories(@CurrentUser() user: AuthenticatedUser) {
    return this.expenses.listCategories(user);
  }

  @Get('categories/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'One expense category with usage totals' })
  async getCategory(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenses.getCategory(user, id);
  }

  @Patch('categories/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Update an expense category (deactivation is blocked while expenses reference it)' })
  async updateCategory(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateExpenseCategoryDto,
  ) {
    return this.expenses.updateCategory(user, id, dto);
  }

  @Delete('categories/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Deactivate an expense category (blocked while expenses reference it)' })
  async deleteCategory(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenses.deactivateCategory(user, id);
  }

  // ── Vendors ─────────────────────────────────────────────────────────────

  @Post('vendors')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Create a vendor' })
  async createVendor(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateVendorDto) {
    return this.expenses.createVendor(user, dto);
  }

  @Get('vendors')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'List vendors with usage totals' })
  async listVendors(@CurrentUser() user: AuthenticatedUser) {
    return this.expenses.listVendors(user);
  }

  @Get('vendors/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'One vendor with usage totals' })
  async getVendor(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenses.getVendor(user, id);
  }

  @Patch('vendors/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Update a vendor (deactivation is blocked while expenses reference it)' })
  async updateVendor(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateVendorDto,
  ) {
    return this.expenses.updateVendor(user, id, dto);
  }

  @Delete('vendors/:id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Deactivate a vendor (blocked while expenses reference it)' })
  async deleteVendor(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenses.deactivateVendor(user, id);
  }

  // ── Reports ─────────────────────────────────────────────────────────────
  // NOTE: static 'reports/...' and 'export' routes are declared before
  // the ':id' routes — Express matches in registration order.

  @Get('reports/monthly')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Monthly expense report: totals by category, vendor and payment method' })
  async monthlyReport(@CurrentUser() user: AuthenticatedUser, @Query() query: MonthlyExpenseReportQueryDto) {
    return this.expenses.monthlyReport(user, query);
  }

  @Get('reports/monthly/export')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Export the monthly expense report as Excel (.xlsx) or CSV (?format=csv)' })
  async exportMonthlyReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExpenseReportExportQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.expenses.exportMonthlyReport(user, query);
    res.set({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }

  @Get('reports/yearly')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Yearly expense report: 12-month series plus by-category and by-vendor totals' })
  async yearlyReport(@CurrentUser() user: AuthenticatedUser, @Query() query: YearlyExpenseReportQueryDto) {
    return this.expenses.yearlyReport(user, query);
  }

  @Get('reports/yearly/export')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Export the yearly expense report as Excel (.xlsx) or CSV (?format=csv)' })
  async exportYearlyReport(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExpenseReportExportQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.expenses.exportYearlyReport(user, query);
    res.set({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }

  // ── Expenses ────────────────────────────────────────────────────────────

  @Post()
  @Roles(...RECORDERS)
  @ApiOperation({ summary: 'Record an expense (starts PENDING; Super Admin and Accountant only)' })
  async createExpense(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateExpenseDto) {
    return this.expenses.createExpense(user, dto);
  }

  @Get()
  @Roles(...STAFF)
  @ApiOperation({ summary: 'List expenses with filters and totals' })
  async listExpenses(@CurrentUser() user: AuthenticatedUser, @Query() query: ExpenseQueryDto) {
    return this.expenses.listExpenses(user, query);
  }

  @Get('export')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Export the filtered expense list as Excel (.xlsx) or CSV (?format=csv)' })
  async exportExpenses(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ExpenseExportQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.expenses.exportExpenses(user, query);
    res.set({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }

  @Get(':id')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'One expense with category, vendor and receipt' })
  async getExpense(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenses.getExpense(user, id);
  }

  @Patch(':id')
  @Roles(...RECORDERS)
  @ApiOperation({ summary: 'Edit a pending expense' })
  async updateExpense(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.expenses.updateExpense(user, id, dto);
  }

  @Post(':id/approve')
  @Roles(...APPROVERS)
  @ApiOperation({ summary: 'Approve a pending expense (Super Admin and Admin only)' })
  async approveExpense(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ApproveExpenseDto,
  ) {
    return this.expenses.approveExpense(user, id, dto);
  }

  @Post(':id/reject')
  @Roles(...APPROVERS)
  @ApiOperation({ summary: 'Reject a pending expense (reason required)' })
  async rejectExpense(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RejectExpenseDto,
  ) {
    return this.expenses.rejectExpense(user, id, dto);
  }

  @Post(':id/mark-paid')
  @Roles(...RECORDERS)
  @ApiOperation({ summary: 'Mark an approved expense as paid' })
  async markPaidExpense(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: MarkExpensePaidDto,
  ) {
    return this.expenses.markExpensePaid(user, id, dto);
  }

  @Post(':id/void')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Void an expense (reason required; history and receipt are kept)' })
  async voidExpense(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VoidExpenseDto,
  ) {
    return this.expenses.voidExpense(user, id, dto);
  }

  // ── Receipts ────────────────────────────────────────────────────────────

  @Post(':id/receipt')
  @Roles(...RECORDERS)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ok = Boolean(ALLOWED_RECEIPT_MIME_TYPES[file.mimetype]);
        cb(ok ? null : new BadRequestException(`File type ${file.mimetype} is not allowed`), ok);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a receipt for an expense (JPG, PNG, WebP or PDF, max 10 MB)' })
  async uploadReceipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.expenses.uploadReceipt(user, id, file);
  }

  @Get(':id/receipt/download')
  @Roles(...STAFF)
  @ApiOperation({ summary: 'Download an expense receipt (permission-checked)' })
  async downloadReceipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.expenses.downloadReceipt(user, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/"/g, '')}"`);
    createReadStream(file.filePath).pipe(res);
  }

  @Delete(':id/receipt')
  @Roles(...RECORDERS)
  @ApiOperation({ summary: 'Remove a receipt from an expense (the file is kept, only the link is removed)' })
  async deleteReceipt(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.expenses.deleteReceipt(user, id);
  }
}
