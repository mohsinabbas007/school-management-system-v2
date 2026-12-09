import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { SyllabusController } from './syllabus.controller';
import { SyllabusService } from './syllabus.service';

/**
 * Module 9 — Syllabus: one syllabus per class + subject + term, ordered
 * topics with completion tracking (status + who/when), syllabus-level file
 * attachments on local disk, and a class/subject progress overview.
 * Completion is always derived from the topics, never stored.
 */
@Module({
  imports: [AuditModule],
  controllers: [SyllabusController],
  providers: [SyllabusService],
  exports: [SyllabusService],
})
export class SyllabusModule {}
