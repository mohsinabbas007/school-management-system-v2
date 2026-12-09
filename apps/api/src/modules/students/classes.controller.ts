import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ClassesService } from './classes.service';
import {
  AssignSubjectDto,
  CreateClassDto,
  CreateSectionDto,
  CreateSubjectDto,
  UpdateClassDto,
  UpdateClassSubjectDto,
  UpdateSectionDto,
  UpdateSubjectDto,
} from './dto/students.dto';

/**
 * Classes, sections and subjects (architecture Schema A). Staff-only:
 * students and parents see class information embedded in the student
 * detail response, not through these routes.
 */
@ApiTags('classes')
@ApiBearerAuth('access-token')
@Controller('classes')
@UseGuards(RolesGuard)
@Roles('SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER')
export class ClassesController {
  constructor(private readonly classes: ClassesService) {}

  // ── Classes ─────────────────────────────────────────────────────────────

  @Get()
  @ApiOperation({ summary: 'List classes for an academic year (defaults to the current year), with sections' })
  list(@Query('academicYearId') academicYearId?: string) {
    return this.classes.listClasses(academicYearId);
  }

  // ── Subjects ────────────────────────────────────────────────────────────
  // Declared before the :id routes: otherwise GET /classes/subjects would
  // match GET /classes/:id with id="subjects".

  @Get('subjects')
  @ApiOperation({ summary: 'List all subjects' })
  listSubjects() {
    return this.classes.listSubjects();
  }

  @Post('subjects')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Create a subject' })
  @ApiResponse({ status: 409, description: 'A subject with this code already exists' })
  createSubject(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateSubjectDto) {
    return this.classes.createSubject(actor, dto);
  }

  @Patch('subjects/:subjectId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Edit a subject' })
  updateSubject(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('subjectId') subjectId: string,
    @Body() dto: UpdateSubjectDto,
  ) {
    return this.classes.updateSubject(actor, subjectId, dto);
  }

  @Delete('subjects/:subjectId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Soft-delete a subject (blocked while assigned to classes)' })
  deleteSubject(@CurrentUser() actor: AuthenticatedUser, @Param('subjectId') subjectId: string) {
    return this.classes.deleteSubject(actor, subjectId);
  }

  @Post()
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Create a class (optionally with sections)' })
  @ApiResponse({ status: 409, description: 'A class with this name already exists in the year' })
  create(@CurrentUser() actor: AuthenticatedUser, @Body() dto: CreateClassDto) {
    return this.classes.createClass(actor, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one class with its sections' })
  get(@Param('id') id: string) {
    return this.classes.getClass(id);
  }

  @Patch(':id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Rename a class' })
  update(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string, @Body() dto: UpdateClassDto) {
    return this.classes.updateClass(actor, id, dto);
  }

  @Delete(':id')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Soft-delete a class (blocked when it has enrolments)' })
  delete(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.classes.deleteClass(actor, id);
  }

  // ── Sections ────────────────────────────────────────────────────────────

  @Get(':id/sections')
  @ApiOperation({ summary: 'List sections of a class' })
  listSections(@Param('id') id: string) {
    return this.classes.listSections(id);
  }

  @Post(':id/sections')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Add a section to a class' })
  createSection(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateSectionDto,
  ) {
    return this.classes.createSection(actor, id, dto);
  }

  @Patch(':id/sections/:sectionId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Edit a section (name, capacity, class teacher)' })
  updateSection(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('sectionId') sectionId: string,
    @Body() dto: UpdateSectionDto,
  ) {
    return this.classes.updateSection(actor, id, sectionId, dto);
  }

  @Delete(':id/sections/:sectionId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Soft-delete a section (blocked when it has enrolments)' })
  deleteSection(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('sectionId') sectionId: string,
  ) {
    return this.classes.deleteSection(actor, id, sectionId);
  }

  // ── Class ↔ subject assignments ─────────────────────────────────────────

  @Get(':id/subjects')
  @ApiOperation({ summary: 'List the subjects assigned to a class, with teachers' })
  listClassSubjects(@Param('id') id: string) {
    return this.classes.listClassSubjects(id);
  }

  @Post(':id/subjects')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Assign a subject to a class (or update the existing assignment)' })
  assignSubject(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AssignSubjectDto,
  ) {
    return this.classes.assignSubject(actor, id, dto);
  }

  @Patch(':id/subjects/:subjectId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Edit a class-subject assignment (teacher, max/pass marks)' })
  updateClassSubject(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('subjectId') subjectId: string,
    @Body() dto: UpdateClassSubjectDto,
  ) {
    return this.classes.updateClassSubject(actor, id, subjectId, dto);
  }

  @Delete(':id/subjects/:subjectId')
  @Roles('SUPER_ADMIN', 'ADMIN')
  @ApiOperation({ summary: 'Remove a subject from a class' })
  removeClassSubject(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Param('subjectId') subjectId: string,
  ) {
    return this.classes.removeClassSubject(actor, id, subjectId);
  }
}
