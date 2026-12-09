import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SettingsModule } from '../settings/settings.module';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';

/**
 * Module 7 — Expenses: categories, vendors, expenses with an approval
 * workflow (PENDING → APPROVED → PAID, or REJECTED; VOID keeps history),
 * receipt uploads on local disk, and monthly/yearly reports.
 * SettingsModule is used for the school timezone (paid dates, future-date
 * checks); AuditModule for the append-only audit log.
 */
@Module({
  imports: [AuditModule, SettingsModule],
  controllers: [ExpensesController],
  providers: [ExpensesService],
  exports: [ExpensesService],
})
export class ExpensesModule {}
