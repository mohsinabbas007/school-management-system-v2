import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
import { AttendanceService } from './attendance.service';
import {
  ClassAttendanceQueryDto,
  CorrectAttendanceDto,
  MarkAllPresentDto,
  MarkAttendanceDto,
  MonthlyReportQueryDto,
  SchoolDaysQueryDto,
  SetSchoolDayDto,
  StudentAttendanceQueryDto,
} from './dto/attendance.dto';

const ALL_ROLES = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER', 'STUDENT', 'PARENT'] as const;
const MARKERS = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'] as const;
const CLASS_READERS = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] as const;
const SCHOOL_DAY_MANAGERS = ['SUPER_ADMIN', 'ADMIN'] as const;

@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('attendance')
@UseGuards(RolesGuard)
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Post('mark')
  @Roles(...MARKERS)
  @ApiOperation({
    summary: 'Mark attendance for a class/section on a date (bulk upsert; re-marking updates)',
  })
  async mark(@CurrentUser() user: AuthenticatedUser, @Body() dto: MarkAttendanceDto) {
    return this.attendance.markBulk(user, dto);
  }

  @Post('mark-all-present')
  @Roles(...MARKERS)
  @ApiOperation({ summary: 'Mark every enrolled student in a class/section present for a date' })
  async markAllPresent(@CurrentUser() user: AuthenticatedUser, @Body() dto: MarkAllPresentDto) {
    return this.attendance.markAllPresent(user, dto);
  }

  @Get('class')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'Roster for a class/section on a date, with each student’s record' })
  async getClass(@CurrentUser() user: AuthenticatedUser, @Query() query: ClassAttendanceQueryDto) {
    return this.attendance.getClassAttendance(user, query);
  }

  @Get('student/:studentId')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'A student’s attendance history + summary over a date range' })
  async getStudent(
    @CurrentUser() user: AuthenticatedUser,
    @Param('studentId') studentId: string,
    @Query() query: StudentAttendanceQueryDto,
  ) {
    return this.attendance.getStudentHistory(user, studentId, query);
  }

  @Get('reports/monthly')
  @Roles(...CLASS_READERS)
  @ApiOperation({ summary: 'Monthly attendance report for a class/section (per-student grid)' })
  async monthly(@CurrentUser() user: AuthenticatedUser, @Query() query: MonthlyReportQueryDto) {
    return this.attendance.getMonthlyReport(user, query);
  }

  @Get('reports/monthly/export')
  @Roles(...CLASS_READERS)
  @ApiOperation({ summary: 'Export the monthly report as Excel (.xlsx) or CSV (?format=csv)' })
  async exportMonthly(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: MonthlyReportQueryDto,
    @Res() res: Response,
  ) {
    const result = await this.attendance.exportMonthlyReport(user, query, query.format ?? 'xlsx');
    res.set({
      'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }

  @Get('today')
  @Roles(...ALL_ROLES)
  @ApiOperation({ summary: 'Today’s attendance summary (counts by status, per class)' })
  async today(@CurrentUser() user: AuthenticatedUser) {
    return this.attendance.getTodaySummary(user);
  }

  // NOTE: the static 'school-days' routes must be declared before the
  // ':id' route — Express matches in registration order, and 'school-days'
  // would otherwise be swallowed as an attendance record id.
  @Get('school-days')
  @Roles(...CLASS_READERS)
  @ApiOperation({ summary: 'School calendar entries (working days / holidays) for a range' })
  async listSchoolDays(@CurrentUser() user: AuthenticatedUser, @Query() query: SchoolDaysQueryDto) {
    return this.attendance.listSchoolDays(user, query);
  }

  @Patch('school-days')
  @Roles(...SCHOOL_DAY_MANAGERS)
  @ApiOperation({ summary: 'Set a date as a working day or a holiday (Admin only)' })
  async setSchoolDay(@CurrentUser() user: AuthenticatedUser, @Body() dto: SetSchoolDayDto) {
    return this.attendance.setSchoolDay(user, dto);
  }

  @Patch(':id')
  @Roles(...MARKERS)
  @ApiOperation({ summary: 'Correct a single attendance record (reason required, audit-logged)' })
  async correct(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CorrectAttendanceDto,
  ) {
    return this.attendance.correctRecord(user, id, dto);
  }
}
