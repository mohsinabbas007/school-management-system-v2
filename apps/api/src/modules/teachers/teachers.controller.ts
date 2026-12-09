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
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { TeachersService } from './teachers.service';
import {
  CreateAdvanceDto,
  CreateSalaryStructureDto,
  CreateTeacherDto,
  TeacherAssignmentDto,
  TeacherQueryDto,
  UpdateTeacherDto,
} from './dto/teachers.dto';

const MANAGERS = ['SUPER_ADMIN', 'ADMIN'] as const;
const READERS = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'] as const;
const PAYROLL_STAFF = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'] as const;

@ApiTags('Teachers')
@ApiBearerAuth()
@Controller('teachers')
@UseGuards(RolesGuard)
export class TeachersController {
  constructor(private readonly teachers: TeachersService) {}

  @Post()
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Create a teacher profile, optionally creating the login too' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateTeacherDto) {
    return this.teachers.createTeacher(user, dto);
  }

  @Get()
  @Roles(...READERS)
  @ApiOperation({ summary: 'List teachers (a teacher sees only their own profile)' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: TeacherQueryDto) {
    return this.teachers.listTeachers(user, query);
  }

  @Get(':id')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Teacher detail: profile, assignments, leave, salary, payslips' })
  async get(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.teachers.getTeacher(user, id);
  }

  // ── Profile photo (Phase 2 Step 5) ──────────────────────────────────────

  @Post(':id/photo')
  @Roles(...MANAGERS)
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
  @ApiOperation({ summary: 'Upload a teacher profile photo (JPG/PNG, max 2 MB)' })
  @ApiResponse({ status: 400, description: 'File too large or of a disallowed type' })
  uploadPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.teachers.uploadPhoto(user, id, file);
  }

  @Get(':id/photo')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Download a teacher profile photo (permission-checked, same scope as the profile)' })
  async downloadPhoto(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.teachers.getPhoto(user, id);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Content-Disposition', `inline; filename="${file.fileName.replace(/"/g, '')}"`);
    createReadStream(file.filePath).pipe(res);
  }

  @Delete(':id/photo')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Remove a teacher profile photo (the file is kept on record)' })
  deletePhoto(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.teachers.deletePhoto(user, id);
  }

  @Patch(':id')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Update a teacher profile' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateTeacherDto,
  ) {
    return this.teachers.updateTeacher(user, id, dto);
  }

  @Delete(':id')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Soft-delete a teacher profile (history is kept)' })
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.teachers.deleteTeacher(user, id);
    return { message: 'Teacher profile deleted' };
  }

  @Post(':id/assignments')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Assign a teacher to a class/subject or as a class teacher' })
  async assign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: TeacherAssignmentDto,
  ) {
    return this.teachers.assignTeacher(user, id, dto);
  }

  @Delete(':id/assignments')
  @Roles(...MANAGERS)
  @ApiOperation({ summary: 'Remove a teacher assignment' })
  async unassign(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: TeacherAssignmentDto,
  ) {
    return this.teachers.unassignTeacher(user, id, dto);
  }

  @Post(':id/salary-structures')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Create a new (versioned) salary structure for a teacher' })
  async createStructure(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateSalaryStructureDto,
  ) {
    return this.teachers.createSalaryStructure(user, id, dto);
  }

  @Get(':id/salary-structures')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Salary structure history for a teacher' })
  async listStructures(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.teachers.listSalaryStructures(user, id);
  }

  @Post(':id/advances')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Record a salary advance for a teacher' })
  async createAdvance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateAdvanceDto,
  ) {
    return this.teachers.createAdvance(user, id, dto);
  }

  @Get(':id/advances')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Advance history (with remaining balances) for a teacher' })
  async listAdvances(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.teachers.listAdvances(user, id);
  }

  @Post(':id/advances/:advanceId/cancel')
  @Roles(...PAYROLL_STAFF)
  @ApiOperation({ summary: 'Cancel an active advance (remaining balance is written off)' })
  async cancelAdvance(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('advanceId') advanceId: string,
    @Body() body: { reason?: string },
  ) {
    return this.teachers.cancelAdvance(user, id, advanceId, body?.reason);
  }
}
