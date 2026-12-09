import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  CreatePromotionRuleDto,
  PromotionOverrideDto,
  PromotionPreviewDto,
  UpdatePromotionRuleDto,
} from './dto/results.dto';
import { PromotionService } from './promotion.service';

/**
 * Promotion endpoints (Module 5). Admin-only: previewing, confirming and
 * overriding a promotion run are school-administration actions.
 *
 * Static routes (runs/preview, rules) are declared before :id so NestJS
 * never treats them as a run id.
 */
@ApiTags('Promotion')
@ApiBearerAuth()
@Controller('promotion')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'ADMIN')
export class PromotionController {
  constructor(private readonly promotion: PromotionService) {}

  @Get('years')
  @ApiOperation({ summary: 'Academic years (for the promotion and exam pickers)' })
  async listYears(@CurrentUser() user: AuthenticatedUser) {
    return this.promotion.listAcademicYears();
  }

  @Get('rules')
  @ApiOperation({ summary: 'Promotion rule for a class (the default rule when none is saved)' })
  async getRule(
    @CurrentUser() user: AuthenticatedUser,
    @Query('academicYearId') academicYearId: string,
    @Query('classId') classId: string,
  ) {
    return this.promotion.getRule(user, academicYearId, classId);
  }

  @Post('rules')
  @ApiOperation({ summary: 'Create or replace the promotion rule for a class' })
  async upsertRule(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreatePromotionRuleDto) {
    return this.promotion.upsertRule(user, dto);
  }

  @Patch('rules/:id')
  @ApiOperation({ summary: 'Update a promotion rule' })
  async updateRule(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdatePromotionRuleDto,
  ) {
    return this.promotion.updateRule(user, id, dto);
  }

  @Post('runs/preview')
  @ApiOperation({ summary: 'Preview a promotion run — computes decisions, creates no enrolments' })
  async preview(@CurrentUser() user: AuthenticatedUser, @Body() dto: PromotionPreviewDto) {
    return this.promotion.preview(user, dto);
  }

  @Get('runs')
  @ApiOperation({ summary: 'Recent promotion runs' })
  async listRuns(@CurrentUser() user: AuthenticatedUser) {
    return this.promotion.listRuns(user);
  }

  @Get('runs/:id')
  @ApiOperation({ summary: 'One promotion run with its decisions' })
  async getRun(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.promotion.getRun(user, id);
  }

  @Patch('runs/:id/decisions/:decisionId')
  @ApiOperation({ summary: 'Manually override one decision (reason required, audit-logged)' })
  async overrideDecision(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('decisionId') decisionId: string,
    @Body() dto: PromotionOverrideDto,
  ) {
    return this.promotion.overrideDecision(user, id, decisionId, dto);
  }

  @Post('runs/:id/confirm')
  @ApiOperation({ summary: 'Confirm a preview run — creates the next-year enrolments (idempotent)' })
  async confirmRun(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.promotion.confirmRun(user, id);
  }

  @Post('runs/:id/cancel')
  @ApiOperation({ summary: 'Cancel a preview run' })
  async cancelRun(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.promotion.cancelRun(user, id);
  }
}
