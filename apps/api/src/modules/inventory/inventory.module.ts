import { forwardRef, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { FeesModule } from '../fees/fees.module';
import { SettingsModule } from '../settings/settings.module';
import { StudentsModule } from '../students/students.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { SaleInvoicePdfService } from './sale-invoice-pdf.service';

/**
 * Module 8 — Inventory (books & uniforms): items and variants, purchases
 * from Module 7 vendors, sales/issues to students, stock adjustments,
 * low-stock alerts, valuation and sales reports, and the charge-to-
 * invoice flow (Module 4 INVENTORY line items). FeesModule is imported
 * via forwardRef (and imports this module back the same way): sales add
 * INVENTORY lines to open invoices, and invoice generation attaches
 * pending charges. StudentsModule is used for the current academic year
 * and enrolment checks; SettingsModule for the school timezone.
 */
@Module({
  imports: [AuditModule, SettingsModule, StudentsModule, forwardRef(() => FeesModule)],
  controllers: [InventoryController],
  providers: [InventoryService, SaleInvoicePdfService],
  exports: [InventoryService],
})
export class InventoryModule {}
