import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ALLOWED_DOCUMENT_MIME_TYPES, DocumentsService } from './documents.service';
import type { DocumentType } from '@sms/shared';
import {
  CreateDocumentDto,
  CreateEnrollmentDto,
  CreateGuardianDto,
  CreateStudentDto,
  StudentQueryDto,
  UpdateEnrollmentDto,
  UpdateGuardianDto,
  UpdateStudentDto,
} from './dto/students.dto';
import { ImportService } from './import.service';
import { StudentsService } from './students.service';

/**
 * Students (architecture §7, §11). Role checks on the route are a first
 * gate; the service layer enforces ownership scoping (Student/Parent only
 * their own record, Teacher only their own classes) and answers 404 for
 * out-of-scope students.
 *
 * Static routes (export, import/...) are declared before :id so NestJS
 * does not match them as a student id.
 */
@ApiTags('students')
@ApiBearerAuth('access-token')
@Controller('students')
@UseGuards(RolesGuard)
export class StudentsController {
  constructor(
    private readonly students: StudentsService,
    private readonly documents: DocumentsService,
    private readonly imports: ImportService,
  ) {}

  // ── Students ────────────────────────────────────────────────────────────

  @Post()
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Admit a student (with first enrolment and optional guardians)' })
  @ApiResponse({ status: 201, description: 'Student admitted' })
  @ApiResponse({ status: 409, description: 'Admission number or roll number already taken' })
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateStudentDto) {
    return this.students.create(actor, dto);
  }

  @Get('export')
  @Roles('SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER')
  @ApiOperation({ summary: 'Export the filtered student list to Excel or CSV (max 5000 rows)' })
  async export(
    @CurrentUser() actor: AuthenticatedUser,
    @Query() query: StudentQueryDto,
    @Query('format') format: 'xlsx' | 'csv' = 'xlsx',
    @Res() res: Response,
  ): Promise<void> {
    const buffer = await this.imports.exportStudents(actor, query, format === 'csv' ? 'csv' : 'xlsx');
    const ext = format === 'csv' ? 'csv' : 'xlsx';
    const mime =
      format === 'csv'
        ? 'text/csv'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    res.setHeader('Content-Type', mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="students-export-${new Date().toISOString().slice(0, 10)}.${ext}"`,
    );
    res.send(buffer);
  }

  @Get('import/template')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Download the bulk-import spreadsheet template' })
  template(@Res() res: Response): void {
    const buffer = this.imports.template();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="student-import-template.xlsx"');
    res.send(buffer);
  }

  @Post('import/dry-run')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ok =
          /\.xlsx?$/i.test(file.originalname) ||
          /\.csv$/i.test(file.originalname) ||
          file.mimetype.includes('spreadsheet') ||
          file.mimetype === 'text/csv';
        cb(ok ? null : new BadRequestException('Only .xlsx and .csv files are accepted'), ok);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Validate a bulk-import file without creating anything (dry run)' })
  dryRun(@CurrentUser() actor: AuthenticatedUser, @UploadedFile() file: Express.Multer.File) {
    return this.imports.dryRun(actor, file);
  }

  @Post('import/commit')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ok =
          /\.xlsx?$/i.test(file.originalname) ||
          /\.csv$/i.test(file.originalname) ||
          file.mimetype.includes('spreadsheet') ||
          file.mimetype === 'text/csv';
        cb(ok ? null : new BadRequestException('Only .xlsx and .csv files are accepted'), ok);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Commit a bulk import — creates valid rows only, reports the rest' })
  commit(@CurrentUser() actor: AuthenticatedUser, @UploadedFile() file: Express.Multer.File) {
    return this.imports.commit(actor, file);
  }

  @Get()
  @ApiOperation({ summary: 'List students — search, filters, sort, pagination (scoped to the caller)' })
  list(@CurrentUser() actor: AuthenticatedUser, @Query() query: StudentQueryDto) {
    return this.students.list(actor, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a student profile with guardians, enrolments and documents' })
  @ApiResponse({ status: 404, description: 'Student not found or outside the caller’s scope' })
  findById(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Query('academicYearId') academicYearId?: string,
  ) {
    return this.students.findById(actor, id, academicYearId);
  }

  // ── Profile photo (Phase 2 Step 5) ──────────────────────────────────────

  @Post(':id/photo')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 2 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ok = file.mimetype === 'image/jpeg' || file.mimetype === 'image/png';
        cb(ok ? null : new BadRequestException('Photo must be a JPG or PNG image'), ok);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a student profile photo (JPG/PNG, max 2 MB)' })
  @ApiResponse({ status: 400, description: 'File too large or of a disallowed type' })
  uploadPhoto(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.students.uploadPhoto(actor, id, file);
  }

  @Get(':id/photo')
  @ApiOperation({ summary: 'Download a student profile photo (permission-checked, same scope as the profile)' })
  async downloadPhoto(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.students.getPhoto(actor, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    createReadStream(file.filePath).pipe(res);
  }

  @Delete(':id/photo')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Remove a student profile photo (the file is kept on record)' })
  deletePhoto(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.students.deletePhoto(actor, id);
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Edit a student profile' })
  update(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateStudentDto) {
    return this.students.update(actor, id, dto);
  }

  @Post(':id/deactivate')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Mark a student as left (their login, if any, is revoked)' })
  deactivate(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.students.deactivate(actor, id);
  }

  @Post(':id/reactivate')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Reactivate a student who left (or restore a soft-deleted one)' })
  reactivate(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.students.reactivate(actor, id);
  }

  @Post(':id/restore')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Restore a soft-deleted student' })
  restore(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.students.restore(actor, id);
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Soft-delete a student (record and history are kept)' })
  delete(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.students.softDelete(actor, id);
  }

  // ── Enrolments ──────────────────────────────────────────────────────────

  @Post(':id/enrollments')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Enrol a student in a class/section for an academic year' })
  @ApiResponse({ status: 409, description: 'Student already enrolled in that year' })
  addEnrollment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateEnrollmentDto,
  ) {
    return this.students.addEnrollment(actor, id, dto);
  }

  @Patch(':id/enrollments/:enrollmentId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Move an enrolment to another class/section, or change roll number / status' })
  updateEnrollment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('enrollmentId') enrollmentId: string,
    @Body() dto: UpdateEnrollmentDto,
  ) {
    return this.students.updateEnrollment(actor, id, enrollmentId, dto);
  }

  // ── Guardians ───────────────────────────────────────────────────────────

  @Get(':id/guardians')
  @ApiOperation({ summary: 'List a student’s guardians' })
  listGuardians(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.students.listGuardians(actor, id);
  }

  @Post(':id/guardians')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Add/link a guardian (optionally creating their parent login)' })
  addGuardian(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateGuardianDto,
  ) {
    return this.students.addGuardian(actor, id, dto);
  }

  @Patch(':id/guardians/:guardianId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Edit a guardian of this student' })
  updateGuardian(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('guardianId') guardianId: string,
    @Body() dto: UpdateGuardianDto,
  ) {
    return this.students.updateGuardian(actor, id, guardianId, dto);
  }

  @Delete(':id/guardians/:guardianId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Unlink a guardian from this student' })
  unlinkGuardian(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('guardianId') guardianId: string,
  ) {
    return this.students.unlinkGuardian(actor, id, guardianId);
  }

  @Post(':id/guardians/:guardianId/create-login')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Create a parent login for an existing guardian (returns a one-time temporary password)' })
  @ApiResponse({ status: 409, description: 'Guardian already has a login' })
  createGuardianLogin(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('guardianId') guardianId: string,
  ) {
    return this.students.createGuardianLogin(actor, id, guardianId);
  }

  // ── Documents ───────────────────────────────────────────────────────────

  @Get(':id/documents')
  @ApiOperation({ summary: 'List a student’s documents' })
  listDocuments(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.documents.listDocuments(actor, id);
  }

  @Post(':id/documents')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ok = Boolean(ALLOWED_DOCUMENT_MIME_TYPES[file.mimetype]);
        cb(ok ? null : new BadRequestException(`File type ${file.mimetype} is not allowed`), ok);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a document for a student' })
  @ApiResponse({ status: 400, description: 'File too large or of a disallowed type' })
  uploadDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateDocumentDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.documents.upload(actor, id, dto.type as DocumentType, file);
  }

  @Get(':id/documents/:documentId/download')
  @ApiOperation({ summary: 'Download a student document (permission-checked)' })
  async downloadDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.documents.download(actor, id, documentId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/"/g, '')}"`);
    createReadStream(file.filePath).pipe(res);
  }

  @Post(':id/documents/:documentId/verify')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Mark a document as verified' })
  verifyDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
  ) {
    return this.documents.verify(actor, id, documentId);
  }

  @Delete(':id/documents/:documentId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Delete an unverified student document (verified documents are superseded, never deleted)' })
  deleteDocument(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
  ) {
    return this.documents.delete(actor, id, documentId);
  }
}
