import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  BulkMarkEntryDto,
  ClassResultsQueryDto,
  CorrectMarkDto,
  CreateExamDto,
  ExamQueryDto,
  ExamSubjectSetupBodyDto,
  MarkGridQueryDto,
  SingleMarkEntryDto,
  UnlockExamDto,
  UpdateExamDto,
} from './dto/results.dto';
import { ResultsService } from './results.service';

/**
 * Results endpoints (Module 5).
 *
 * Role lists are enforced by RolesGuard; the service adds the finer
 * scoping (teacher's own classes/subjects, student's own records,
 * 404-not-403 for out-of-scope reads). Accountant has no access to any
 * results endpoint — see docs/module-5-results.md for why the brief's
 * "no access" wins over the matrix's "totals only".
 *
 * Static routes (marks/bulk, students/...) are declared before :id so
 * NestJS never treats them as an exam id.
 */
@ApiTags('Results')
@ApiBearerAuth()
@Controller('results')
@UseGuards(RolesGuard)
export class ResultsController {
  constructor(private readonly results: ResultsService) {}

  // ── Exams ─────────────────────────────────────────────────────────────

  @Post('exams')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Create an exam (starts as DRAFT)' })
  async createExam(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateExamDto) {
    return this.results.createExam(user, dto);
  }

  @Get('exams')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'List exams (staff only)' })
  async listExams(@CurrentUser() user: AuthenticatedUser, @Query() query: ExamQueryDto) {
    return this.results.listExams(user, query);
  }

  @Get('exams/:id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'One exam with its subject setup' })
  async getExam(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.results.getExam(user, id);
  }

  @Patch('exams/:id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Edit a draft exam' })
  async updateExam(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateExamDto,
  ) {
    return this.results.updateExam(user, id, dto);
  }

  @Delete('exams/:id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Delete a draft exam that has no marks' })
  async deleteExam(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.results.deleteExam(user, id);
    return { deleted: true };
  }

  @Post('exams/:id/subjects')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Set which subjects an exam covers, with max marks per subject' })
  async setExamSubjects(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ExamSubjectSetupBodyDto,
  ) {
    return this.results.setExamSubjects(user, id, dto.subjects);
  }

  @Post('exams/:id/open')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Open a draft exam for mark entry (DRAFT → OPEN; use /unlock with a reason for a locked or published exam)' })
  async openExam(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.results.transitionExam(user, id, 'OPEN');
  }

  @Post('exams/:id/lock')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Lock an open exam (OPEN → LOCKED): marks can no longer be entered' })
  async lockExam(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.results.transitionExam(user, id, 'LOCKED');
  }

  @Post('exams/:id/publish')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Publish an exam (OPEN/LOCKED → PUBLISHED): results become visible to students and parents' })
  async publishExam(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.results.transitionExam(user, id, 'PUBLISHED');
  }

  @Post('exams/:id/unlock')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Unlock a locked or published exam (audited, reason required)' })
  async unlockExam(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UnlockExamDto,
  ) {
    return this.results.transitionExam(user, id, 'OPEN', dto.reason);
  }

  // ── Marks ─────────────────────────────────────────────────────────────

  @Get('exams/:id/marks')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Mark-entry grid: enrolled students of a class with their mark for one subject' })
  async getMarkGrid(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: MarkGridQueryDto,
  ) {
    return this.results.getMarkGrid(user, id, query);
  }

  @Post('exams/:id/marks/bulk')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Save a grid of marks (per-row validation errors do not block valid rows)' })
  async enterMarksBulk(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: BulkMarkEntryDto,
  ) {
    return this.results.enterMarksBulk(user, id, dto);
  }

  @Post('exams/:id/marks')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Enter one mark' })
  async enterMarkSingle(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SingleMarkEntryDto,
  ) {
    return this.results.enterMarkSingle(user, id, dto);
  }

  @Patch('marks/:id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Correct one mark (audit-logged, reason required, only while the exam is open)' })
  async correctMark(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CorrectMarkDto,
  ) {
    return this.results.correctMark(user, id, dto);
  }

  // ── Results & report cards ────────────────────────────────────────────

  @Get('exams/:id/results')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Class results for an exam, with rankings' })
  async getClassResults(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Query() query: ClassResultsQueryDto,
  ) {
    return this.results.getClassResults(user, id, query);
  }

  @Get('students/:studentId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT')
  @ApiOperation({ summary: "One student's results (students/parents see only published exams, without rankings)" })
  async getStudentResults(
    @CurrentUser() user: AuthenticatedUser,
    @Param('studentId') studentId: string,
    @Query('examId') examId?: string,
  ) {
    return this.results.getStudentResults(user, studentId, examId);
  }

  @Get('students/:studentId/final-result')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT')
  @ApiOperation({ summary: 'Final (annual) Result card for one student — per-term % and overall % (derived)' })
  async getFinalResultCard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('studentId') studentId: string,
    @Query('academicYearId') academicYearId?: string,
  ) {
    return this.results.getFinalResultCard(user, studentId, academicYearId);
  }

  @Get('students/:studentId/report-card')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT')
  @ApiOperation({ summary: 'Report-card data for one student in one exam (for the print view)' })
  async getReportCard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('studentId') studentId: string,
    @Query('examId') examId: string,
  ) {
    return this.results.getReportCardData(user, examId, studentId);
  }

  @Get('exams/:id/report-cards/:studentId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT')
  @ApiOperation({ summary: 'Download the report-card PDF for one student in one exam' })
  @ApiResponse({ status: 200, description: 'A real PDF' })
  async downloadReportCard(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('studentId') studentId: string,
    @Res() res: Response,
  ) {
    const result = await this.results.downloadReportCard(user, id, studentId);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${result.filename}"`,
    });
    res.send(result.buffer);
  }
}
