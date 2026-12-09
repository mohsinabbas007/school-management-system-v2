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
