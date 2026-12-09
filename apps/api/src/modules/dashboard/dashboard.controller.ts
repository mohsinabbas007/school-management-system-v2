import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DashboardService } from './dashboard.service';
import {
  DashboardSummaryQueryDto,
  IncomeVsExpensesQueryDto,
} from './dto/dashboard.dto';

const ALL_ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'ACCOUNTANT',
  'TEACHER',
  'STUDENT',
  'PARENT',
] as const;

@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
@UseGuards(RolesGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Role-aware dashboard summary: totals, today, charts, activity, notifications, quick actions',
  })
  async getSummary(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: DashboardSummaryQueryDto,
  ) {
    return this.dashboard.getSummary(user, query);
  }

  @Get('charts/income-vs-expenses')
  @Roles('SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT')
  @ApiOperation({ summary: '12-month income-vs-expenses series for a calendar year' })
  async getIncomeVsExpenses(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: IncomeVsExpensesQueryDto,
  ) {
    return this.dashboard.getIncomeVsExpenses(user, query);
  }
}
