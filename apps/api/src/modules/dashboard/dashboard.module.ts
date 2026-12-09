import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { StudentsModule } from '../students/students.module';
import { TeachersModule } from '../teachers/teachers.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

/**
 * Module 11 — Dashboard. No new tables: every figure is derived live
 * from the source modules' data. AttendanceModule and TeachersModule are
 * imported for their (already role-scoped) today summaries; StudentsModule
 * for class scoping and the current academic year.
 */
@Module({
  imports: [AuditModule, AttendanceModule, StudentsModule, TeachersModule],
  controllers: [DashboardController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
