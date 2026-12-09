import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { OnlineTestsController } from './online-tests.controller';
import { OnlineTestsService } from './online-tests.service';

/**
 * Module 10 — Online Tests: question bank, timed tests with server-side
 * timing, automatic marking of objective questions, manual marking of
 * SHORT answers, and reports by student, class, subject and question.
 * Correct answers are never sent to the student client before submission;
 * timing uses the server clock — the client timer is display-only.
 */
@Module({
  imports: [AuditModule],
  controllers: [OnlineTestsController],
  providers: [OnlineTestsService],
  exports: [OnlineTestsService],
})
export class OnlineTestsModule {}
