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
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { createReadStream } from 'node:fs';
import type { Response } from 'express';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ALLOWED_SYLLABUS_MIME_TYPES, SyllabusService } from './syllabus.service';
import {
  CreateSyllabusDto,
  CreateSyllabusTopicDto,
  ReorderSyllabusTopicsDto,
  SetSyllabusTopicStatusDto,
  SyllabusProgressQueryDto,
  SyllabusQueryDto,
  UpdateSyllabusDto,
  UpdateSyllabusTopicDto,
  UploadSyllabusAttachmentDto,
} from './dto/syllabus.dto';

/** Accountant has no syllabus access (architecture §12 matrix: "—"). */
const READERS = ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'] as const;
/** Teachers may write only their own class-subjects (enforced in the service). */
const WRITERS = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'] as const;
/** Deleting a syllabus is admin-only. */
const DELETERS = ['SUPER_ADMIN', 'ADMIN'] as const;

@ApiTags('Syllabus')
@ApiBearerAuth()
@Controller('syllabus')
@UseGuards(RolesGuard)
export class SyllabusController {
  constructor(private readonly syllabus: SyllabusService) {}

  // ── Syllabi ─────────────────────────────────────────────────────────────

  @Post()
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Create a syllabus for a class + subject + term' })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CreateSyllabusDto) {
    return this.syllabus.create(user, dto);
  }

  // Static routes before :id (Module 3 route-ordering lesson).
  @Get('progress')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Progress overview: one row per class-subject-term in scope' })
  async progress(@CurrentUser() user: AuthenticatedUser, @Query() query: SyllabusProgressQueryDto) {
    return this.syllabus.progressOverview(user, query);
  }

  @Get()
  @Roles(...READERS)
  @ApiOperation({ summary: 'List syllabi — filters, sort, pagination (scoped to the caller)' })
  async list(@CurrentUser() user: AuthenticatedUser, @Query() query: SyllabusQueryDto) {
    return this.syllabus.list(user, query);
  }

  @Get(':id')
  @Roles(...READERS)
  @ApiOperation({ summary: 'One syllabus with topics, attachments and derived progress' })
  async getById(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.syllabus.getById(user, id);
  }

  @Patch(':id')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Update a syllabus title, description or objectives' })
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateSyllabusDto,
  ) {
    return this.syllabus.update(user, id, dto);
  }

  @Delete(':id')
  @Roles(...DELETERS)
  @ApiOperation({ summary: 'Soft-delete a syllabus (admin only; topics and history are kept)' })
  async remove(@CurrentUser() user: AuthenticatedUser, @Param('id') id: string) {
    await this.syllabus.remove(user, id);
    return { deleted: true };
  }

  // ── Topics ──────────────────────────────────────────────────────────────

  @Post(':id/topics')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Add a topic to a syllabus (appends at the end unless sequence is given)' })
  async addTopic(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: CreateSyllabusTopicDto,
  ) {
    return this.syllabus.addTopic(user, id, dto);
  }

  @Post(':id/topics/reorder')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Reorder a syllabus topics — topic ids in their new order, every topic exactly once' })
  async reorderTopics(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: ReorderSyllabusTopicsDto,
  ) {
    return this.syllabus.reorderTopics(user, id, dto);
  }

  @Patch(':id/topics/:topicId')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Edit a topic (title, description, planned dates)' })
  async updateTopic(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('topicId') topicId: string,
    @Body() dto: UpdateSyllabusTopicDto,
  ) {
    return this.syllabus.updateTopic(user, id, topicId, dto);
  }

  @Delete(':id/topics/:topicId')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Delete a topic; the remaining topics are resequenced' })
  async deleteTopic(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('topicId') topicId: string,
  ) {
    await this.syllabus.deleteTopic(user, id, topicId);
    return { deleted: true };
  }

  @Post(':id/topics/:topicId/status')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Set a topic status (NOT_STARTED / IN_PROGRESS / DONE); DONE records who and when' })
  async setTopicStatus(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('topicId') topicId: string,
    @Body() dto: SetSyllabusTopicStatusDto,
  ) {
    return this.syllabus.setTopicStatus(user, id, topicId, dto);
  }

  // ── Attachments ─────────────────────────────────────────────────────────

  @Post(':id/attachments')
  @Roles(...WRITERS)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ok = Boolean(ALLOWED_SYLLABUS_MIME_TYPES[file.mimetype]);
        cb(ok ? null : new BadRequestException(`File type ${file.mimetype} is not allowed`), ok);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload an attachment to a syllabus (JPG, PNG, WebP, PDF, DOC, DOCX, TXT; max 10 MB)' })
  async uploadAttachment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UploadSyllabusAttachmentDto,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.syllabus.uploadAttachment(user, id, dto.title, dto.description, file);
  }

  @Get(':id/attachments/:attachmentId/download')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Download a syllabus attachment (permission-checked)' })
  async downloadAttachment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
    @Res() res: Response,
  ) {
    const file = await this.syllabus.downloadAttachment(user, id, attachmentId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(file.sizeBytes));
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    createReadStream(file.filePath).pipe(res);
  }

  @Delete(':id/attachments/:attachmentId')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Remove an attachment — the row only; the file record and file on disk are kept' })
  async deleteAttachment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    await this.syllabus.deleteAttachment(user, id, attachmentId);
    return { deleted: true };
  }
}
