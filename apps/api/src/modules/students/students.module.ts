import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { ClassesController } from './classes.controller';
import { ClassesService } from './classes.service';
import { DocumentsService } from './documents.service';
import { ImportService } from './import.service';
import { StudentsController } from './students.controller';
import { StudentsService } from './students.service';

/**
 * Module 2 — Students: admission, profiles, guardians, enrolments,
 * documents, classes/sections/subjects and bulk import.
 *
 * AuthModule is imported for RefreshTokenService (revoking a deactivated
 * student's sessions); there is no cycle — AuthModule does not import
 * StudentsModule.
 */
@Module({
  imports: [AuditModule, AuthModule],
  controllers: [StudentsController, ClassesController],
  providers: [StudentsService, ClassesService, DocumentsService, ImportService],
  exports: [StudentsService, ClassesService],
})
export class StudentsModule {}
