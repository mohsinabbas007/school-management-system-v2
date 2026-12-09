import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { PayrollService } from './payroll.service';
import {
  GeneratePayrollDto,
  PayrollReportQueryDto,
  PayrollRunQueryDto,
  RecordPayrollPaymentDto,
  VoidPayrollPaymentDto,
} from './dto/teachers.dto';

const PAYROLL_STAFF = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'] as const;
const APPROVERS = ['SUPER_ADMIN', 'ADMIN'] as const;
const PAYSLIP_READERS = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] as const;

@ApiTags('Payroll')
@ApiBearerAuth()
@Controller('payroll')
@UseGuards(RolesGuard)
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  @Post('runs/generate')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Generate a monthly payroll run (idempotent — re-running returns the run)' })
  async generate(@CurrentUser() user: AuthenticatedUser, @Body() dto: GeneratePayrollDto) {
    return this.payroll.generateRun(user, dto);
  }

  @Get('runs')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'List payroll runs' })
  async listRuns(@CurrentUser() user: AuthenticatedUser, @Query() query: PayrollRunQueryDto) {
    return this.payroll.listRuns(user, query);
  }

  @Get('reports/monthly')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Monthly payroll report: totals, status counts, advances outstanding' })
  async monthlyReport(@CurrentUser() user: AuthenticatedUser, @Query() query: PayrollReportQueryDto) {
    return this.payroll.monthlyReport(user, query.month, query.year, query.academicYearId);
  }

  @Get('runs/:id')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Payroll run detail with per-teacher payslips' })
  async getRun(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.payroll.getRun(user, id);
  }

  @Post('runs/:id/approve')
  @Roles(...APPROVERS)
  @ApiOperation({ summary: 'Approve a draft run (freezes the amounts; payments may then be recorded)' })
  async approve(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.payroll.approveRun(user, id);
  }

  @Post('runs/:id/reopen')
  @Roles(...APPROVERS)
  @ApiOperation({ summary: 'Reopen an approved run to draft (only when no payments are recorded)' })
  async reopen(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.payroll.reopenRun(user, id);
  }

  @Delete('runs/:id')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Delete a draft run (advance balances are restored)' })
  async deleteRun(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.payroll.deleteRun(user, id);
    return { message: 'Payroll run deleted' };
  }

  @Get('payslips/:id')
  @Roles(...PAYSLIP_READERS)
  @ApiOperation({ summary: 'Payslip detail with payments (teachers see only their own)' })
  async getPayslip(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.payroll.getPayslip(user, id);
  }

  @Post('payslips/:id/payments')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Record a (partial) salary payment against a payslip' })
  async recordPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RecordPayrollPaymentDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.payroll.recordPayment(user, id, dto, idempotencyKey);
  }

  @Get('payslips/:id/download')
  @Roles(...PAYSLIP_READERS)
  @ApiOperation({ summary: 'Download the salary slip PDF (generated on demand if missing)' })
  async downloadPayslip(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const file = await this.payroll.downloadPayslipPdf(user, id);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Post('payments/:id/void')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Void a salary payment (reopens the balance; only while the run is approved)' })
  async voidPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VoidPayrollPaymentDto,
  ) {
    return this.payroll.voidPayment(user, id, dto);
  }
}
