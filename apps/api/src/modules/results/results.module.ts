import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { DateSheetService } from './date-sheet.service';
import { PromotionController } from './promotion.controller';
import { PromotionService } from './promotion.service';
import { ReportCardPdfService } from './report-card-pdf.service';
import { ResultsController } from './results.controller';
import { ResultsService } from './results.service';

/**
 * Results & Promotion (Module 5).
 *
 * The attendance summary helper imports only the attendance service's
 * exported pure functions (attendancePercentage / parseDateString /
 * toDateString) — the results module reads attendance rows directly
 * through Prisma, so it does not depend on AttendanceModule.
 */
@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [ResultsController, PromotionController],
  providers: [ResultsService, PromotionService, ReportCardPdfService, DateSheetService],
  exports: [ResultsService, PromotionService, DateSheetService],
})
export class ResultsModule {}
