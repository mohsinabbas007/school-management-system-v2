import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { StaffAttendanceService } from './staff-attendance.service';
import {
  CorrectStaffAttendanceDto,
  MarkStaffAttendanceDto,
  StaffAttendanceHistoryQueryDto,
  StaffAttendanceQueryDto,
} from './dto/teachers.dto';

const ALL_STAFF = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] as const;
const MARKERS = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'] as const;

@ApiTags('Staff Attendance')
@ApiBearerAuth()
@Controller('teachers/attendance')
@UseGuards(RolesGuard)
export class StaffAttendanceController {
  constructor(private readonly attendance: StaffAttendanceService) {}

  @Post('mark')
  @Roles(...MARKERS)
  @ApiOperation({ summary: 'Mark staff attendance for a date (bulk upsert; re-marking updates)' })
  async mark(@CurrentUser() user: AuthenticatedUser, @Body() dto: MarkStaffAttendanceDto) {
    return this.attendance.markBulk(user, dto);
  }

  @Post('mark-all-present')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Mark every active teacher present for a date' })
  async markAllPresent(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: { date: string },
  ) {
    return this.attendance.markAllPresent(user, body.date);
  }

  @Get('roster')
  @Roles(...ALL_STAFF)
  @ApiOperation({ summary: 'Staff roster for a date, with each teacher’s record' })
  async roster(@CurrentUser() user: AuthenticatedUser, @Query() query: StaffAttendanceQueryDto) {
    return this.attendance.getRoster(user, query);
  }

  @Get('today')
  @Roles(...ALL_STAFF)
  @ApiOperation({ summary: 'Today’s staff attendance summary (for the dashboard)' })
  async today(@CurrentUser() user: AuthenticatedUser) {
    return this.attendance.getTodaySummary(user);
  }

  @Get(':profileId/history')
  @Roles(...ALL_STAFF)
  @ApiOperation({ summary: 'A teacher’s attendance history + summary over a range' })
  async history(
    @CurrentUser() user: AuthenticatedUser,
    @Param('profileId') profileId: string,
    @Query() query: StaffAttendanceHistoryQueryDto,
  ) {
    return this.attendance.getHistory(user, profileId, query);
  }

  @Patch(':id')
  @Roles(...MARKERS)
  @ApiOperation({ summary: 'Correct one staff attendance record (reason required)' })
  async correct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CorrectStaffAttendanceDto,
  ) {
    return this.attendance.correctRecord(user, id, dto);
  }
}
