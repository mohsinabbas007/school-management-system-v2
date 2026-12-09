import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { HolidaysController } from './holidays.controller';
import { HolidaysService } from './holidays.service';

/**
 * Holidays (Phase 2 Step 4): named date ranges per academic year, synced
 * to non-working SchoolDays so attendance marking is blocked on them and
 * they never count in attendance percentages. Exported for the
 * attendance module, which asks it whether a date is a holiday.
 */
@Module({
  imports: [AuditModule],
  controllers: [HolidaysController],
  providers: [HolidaysService],
  exports: [HolidaysService],
})
export class HolidaysModule {}
