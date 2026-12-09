import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SettingsModule } from '../settings/settings.module';
import { StudentsModule } from '../students/students.module';
import { TeachersController } from './teachers.controller';
import { StaffAttendanceController } from './staff-attendance.controller';
import { LeaveController } from './leave.controller';
import { PayrollController } from './payroll.controller';
import { TeachersService } from './teachers.service';
import { StaffAttendanceService } from './staff-attendance.service';
import { LeaveService } from './leave.service';
import { PayrollService } from './payroll.service';
import { PayslipPdfService } from './payslip-pdf.service';

/**
 * Module 6 — Teachers & Salaries: teacher profiles, assignments, staff
 * attendance, leave requests, salary structures, advances, payroll runs,
 * payslips and salary-slip PDFs. StudentsModule is imported for class
 * scoping (teacher classes, current academic year); SettingsModule for
 * currency, timezone and the slip footer.
 *
 * Controller order matters: StaffAttendanceController and LeaveController
 * are registered BEFORE TeachersController, because Express matches in
 * registration order and `GET /teachers/leave` would otherwise be
 * swallowed by `GET /teachers/:id` (Module 3 route-ordering lesson).
 */
@Module({
  imports: [AuditModule, SettingsModule, StudentsModule],
  controllers: [StaffAttendanceController, LeaveController, TeachersController, PayrollController],
  providers: [
    TeachersService,
    StaffAttendanceService,
    LeaveService,
    PayrollService,
    PayslipPdfService,
  ],
  // StaffAttendanceService is exported for the dashboard (Module 11),
  // which reuses its role-scoped today summary.
  exports: [TeachersService, PayrollService, StaffAttendanceService],
})
export class TeachersModule {}
