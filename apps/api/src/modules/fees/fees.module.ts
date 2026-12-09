import { forwardRef, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SettingsModule } from '../settings/settings.module';
import { StudentsModule } from '../students/students.module';
import { InventoryModule } from '../inventory/inventory.module';
import { FeesController } from './fees.controller';
import { FeesService } from './fees.service';
import { ReceiptPdfService } from './receipt-pdf.service';

/**
 * Module 4 — Fees: fee structures, discounts/scholarships, late-fine
 * rules, monthly invoices, payments, receipts, defaulters and collection
 * reports. StudentsModule is imported for class scoping (teacher classes,
 * current academic year); SettingsModule for currency, timezone, due days
 * and receipt footer. InventoryModule is imported via forwardRef (and
 * imports this module back the same way): invoice generation attaches
 * pending Module 8 inventory charges, and inventory sales add INVENTORY
 * lines to open invoices.
 */
@Module({
  imports: [AuditModule, SettingsModule, StudentsModule, forwardRef(() => InventoryModule)],
  controllers: [FeesController],
  providers: [FeesService, ReceiptPdfService],
  exports: [FeesService],
})
export class FeesModule {}
