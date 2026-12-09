import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { OnlineTestsService } from './online-tests.service';
import {
  CreateOnlineQuestionDto,
  CreateOnlineTestDto,
  MarkTestAnswerDto,
  OnlineQuestionQueryDto,
  OnlineTestAttemptQueryDto,
  OnlineTestQueryDto,
  SaveTestAnswerDto,
  SetOnlineTestQuestionsDto,
  SubjectTestReportQueryDto,
  UpdateOnlineQuestionDto,
  UpdateOnlineTestDto,
} from './dto/online-tests.dto';

/** Teachers manage only their own class-subjects (enforced in the service). */
const WRITERS = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'] as const;
/** Deleting a test or a question is admin-only. */
const DELETERS = ['SUPER_ADMIN', 'ADMIN'] as const;
/** Accountant has no online-tests access (architecture §12 matrix: "—"). */
const READERS = ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'] as const;

@ApiTags('Online Tests')
@ApiBearerAuth()
@Controller('online-tests')
@UseGuards(RolesGuard)
export class OnlineTestsController {
  constructor(private readonly tests: OnlineTestsService) {}

  // ── Question bank ───────────────────────────────────────────────────────

  @Post('questions')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Create a question in the bank (MCQ, True/False or short answer)' })
  async createQuestion(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOnlineQuestionDto) {
    return this.tests.createQuestion(user, dto);
  }

  @Get('questions')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'List bank questions — filters, sort, pagination (staff only)' })
  async listQuestions(@CurrentUser() user: AuthenticatedUser, @Query() query: OnlineQuestionQueryDto) {
    return this.tests.listQuestions(user, query);
  }

  @Get('questions/:id')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'One bank question, with its correct answer (staff only)' })
  async getQuestion(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.getQuestion(user, id);
  }

  @Patch('questions/:id')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Edit a question (refused once it is used by a published test)' })
  async updateQuestion(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateOnlineQuestionDto,
  ) {
    return this.tests.updateQuestion(user, id, dto);
  }

  @Delete('questions/:id')
  @Roles(...DELETERS)
  @ApiOperation({ summary: 'Soft-delete a question (refused once it is used by a published test)' })
  async removeQuestion(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.tests.removeQuestion(user, id);
    return { deleted: true };
  }

  // ── Tests ───────────────────────────────────────────────────────────────

  @Post('tests')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Create a test (draft) for a class + subject' })
  async createTest(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateOnlineTestDto) {
    return this.tests.createTest(user, dto);
  }

  @Get('tests')
  @Roles(...READERS)
  @ApiOperation({ summary: 'List tests — filters, sort, pagination (scoped to the caller)' })
  async listTests(@CurrentUser() user: AuthenticatedUser, @Query() query: OnlineTestQueryDto) {
    return this.tests.listTests(user, query);
  }

  @Get('tests/:id')
  @Roles(...READERS)
  @ApiOperation({ summary: 'One test with its questions (never the correct answers)' })
  async getTest(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.getTest(user, id);
  }

  @Patch('tests/:id')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Edit a draft or scheduled test (an active or closed test cannot be edited)' })
  async updateTest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateOnlineTestDto,
  ) {
    return this.tests.updateTest(user, id, dto);
  }

  @Post('tests/:id/questions')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Set a draft test questions, in order (replaces the whole list)' })
  async setQuestions(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SetOnlineTestQuestionsDto,
  ) {
    return this.tests.setQuestions(user, id, dto);
  }

  @Post('tests/:id/publish')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Publish a draft test (its questions freeze; it becomes scheduled or active)' })
  async publishTest(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.publishTest(user, id);
  }

  @Post('tests/:id/close')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Close a test (auto-submits anyone still taking it)' })
  async closeTest(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.closeTest(user, id);
  }

  @Delete('tests/:id')
  @Roles(...DELETERS)
  @ApiOperation({ summary: 'Soft-delete a draft test with no attempts (admin only)' })
  async removeTest(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.tests.removeTest(user, id);
    return { deleted: true };
  }

  // ── Attempts ────────────────────────────────────────────────────────────

  @Post('tests/:id/start')
  @Roles('STUDENT')
  @ApiOperation({ summary: 'Start an attempt (server clock; one attempt per student per test)' })
  async startAttempt(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.startAttempt(user, id);
  }

  @Get('attempts')
  @Roles(...READERS)
  @ApiOperation({ summary: 'List attempts — filters, pagination (scoped to the caller)' })
  async listAttempts(@CurrentUser() user: AuthenticatedUser, @Query() query: OnlineTestAttemptQueryDto) {
    return this.tests.listAttempts(user, query);
  }

  @Get('attempts/:id')
  @Roles(...READERS)
  @ApiOperation({ summary: 'One attempt with per-question review (correct answers only after the test closes, or for staff)' })
  async getAttempt(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.getAttempt(user, id);
  }

  @Get('attempts/:id/take')
  @Roles('STUDENT')
  @ApiOperation({ summary: 'The live take view: questions in order, saved answers, time left (never the correct answers)' })
  async getTake(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.getTake(user, id);
  }

  @Post('attempts/:id/answers')
  @Roles('STUDENT')
  @ApiOperation({ summary: 'Save one answer (progressive save; null clears it)' })
  async saveAnswer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SaveTestAnswerDto,
  ) {
    return this.tests.saveAnswer(user, id, dto);
  }

  @Post('attempts/:id/submit')
  @Roles('STUDENT')
  @ApiOperation({ summary: 'Submit an attempt (objective questions auto-mark; late submits auto-expire instead)' })
  async submitAttempt(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.tests.submitAttempt(user, id);
  }

  @Post('attempts/:id/answers/:questionId/mark')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Mark a short answer by hand (0..question marks)' })
  async markAnswer(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('questionId') questionId: string,
    @Body() dto: MarkTestAnswerDto,
  ) {
    return this.tests.markAnswer(user, id, questionId, dto);
  }

  // ── Reports ─────────────────────────────────────────────────────────────

  @Get('reports/class/:testId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Class report for a test: averages, distribution, per-student table' })
  async classReport(@CurrentUser() user: AuthenticatedUser, @Param('testId') testId: string) {
    return this.tests.classReport(user, testId);
  }

  @Get('reports/question/:testId')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Question report for a test: item analysis and most-missed questions' })
  async questionReport(@CurrentUser() user: AuthenticatedUser, @Param('testId') testId: string) {
    return this.tests.questionReport(user, testId);
  }

  @Get('reports/student/:studentId')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Report for one student: their attempts and average' })
  async studentReport(@CurrentUser() user: AuthenticatedUser, @Param('studentId') studentId: string) {
    return this.tests.studentReport(user, studentId);
  }

  @Get('reports/subject')
  @Roles('SUPER_ADMIN', 'ADMIN', 'TEACHER')
  @ApiOperation({ summary: 'Subject report: tests, attempts and averages for a subject' })
  async subjectReport(@CurrentUser() user: AuthenticatedUser, @Query() query: SubjectTestReportQueryDto) {
    return this.tests.subjectReport(user, query);
  }
}
