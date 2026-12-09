import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { resolveUploadsDir } from '../../common/uploads-dir';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ConfigService } from '@nestjs/config';
import type { Prisma, Syllabus, SyllabusTopic } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  ClassSubjectProgress,
  PublicSyllabus,
  PublicSyllabusAttachment,
  PublicSyllabusTopic,
  SyllabusTopicStatus,
} from '@sms/shared';
import { progressFromTopics, validatePlannedDates, validateReorder } from './syllabus.progress';
import type {
  CreateSyllabusDto,
  CreateSyllabusTopicDto,
  ReorderSyllabusTopicsDto,
  SetSyllabusTopicStatusDto,
  SyllabusProgressQueryDto,
  SyllabusQueryDto,
  UpdateSyllabusDto,
  UpdateSyllabusTopicDto,
} from './dto/syllabus.dto';

/** MIME types accepted for syllabus attachments (same set as Module 2 documents). */
export const ALLOWED_SYLLABUS_MIME_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'text/plain': '.txt',
};

const SYLLABUS_INCLUDE = {
  class: true,
  subject: true,
  term: { include: { academicYear: true } },
  topics: { orderBy: { sequence: 'asc' as const }, include: { completedBy: true } },
  attachments: { orderBy: { createdAt: 'desc' as const }, include: { file: true } },
} satisfies Prisma.SyllabusInclude;

type SyllabusRow = Prisma.SyllabusGetPayload<{ include: typeof SYLLABUS_INCLUDE }>;

const STAFF_ADMINS = ['SUPER_ADMIN', 'ADMIN'] as const;

export interface DownloadableFile {
  filePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Syllabus (Module 9, architecture §9, §12): one syllabus per
 * class + subject + term, ordered topics with completion tracking, and
 * file attachments stored on local disk under UPLOADS_DIR (Module 2
 * pattern; S3 comes later).
 *
 * Access rules:
 * - Super Admin / Admin: everything (delete is admin-only).
 * - Teacher: read syllabi of their own classes; create/edit topics and
 *   mark completion only for class-subjects they teach (or classes they
 *   are class teacher of). A teacher of another class-subject gets 403
 *   on writes and 404 on reads, so existence is never leaked.
 * - Accountant: no access (matrix "—").
 * - Student / Parent: read-only, only syllabi of their own (children's)
 *   current classes. Out-of-scope reads are 404, not 403.
 * Completion is always derived from the topics, never stored.
 */
@Injectable()
export class SyllabusService {
  private readonly uploadsDir: string;
  private readonly maxFileBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
    const maxMb = config.get<number>('UPLOADS_MAX_FILE_MB', 10);
    this.maxFileBytes = maxMb * 1024 * 1024;
  }

  // ── Scoping helpers ─────────────────────────────────────────────────────

  private async currentAcademicYear() {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('No current academic year is configured');
    return year;
  }

  /** Classes a teacher may read: sections they are class teacher of + subjects they teach. */
  private async teacherClassIds(teacherUserId: string): Promise<string[]> {
    const [sections, subjects] = await Promise.all([
      this.prisma.section.findMany({
        where: { classTeacherId: teacherUserId, deletedAt: null },
        select: { classId: true },
      }),
      this.prisma.classSubject.findMany({ where: { teacherId: teacherUserId }, select: { classId: true } }),
    ]);
    return [...new Set([...sections.map((s) => s.classId), ...subjects.map((s) => s.classId)])];
  }

  /** Classes a student / parent may read: their own (children's) current-year enrolments. */
  private async ownClassIds(actor: AuthenticatedUser): Promise<string[]> {
    let studentIds: string[];
    if (actor.role === 'STUDENT') {
      const row = await this.prisma.student.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      studentIds = row ? [row.id] : [];
    } else {
      // PARENT
      const links = await this.prisma.studentGuardian.findMany({
        where: { guardian: { userId: actor.id }, student: { deletedAt: null } },
        select: { studentId: true },
      });
      studentIds = links.map((l) => l.studentId);
    }
    if (studentIds.length === 0) return [];
    const year = await this.currentAcademicYear();
    const enrollments = await this.prisma.enrollment.findMany({
      where: { studentId: { in: studentIds }, academicYearId: year.id, status: 'ACTIVE' },
      select: { classId: true },
    });
    return [...new Set(enrollments.map((e) => e.classId))];
  }

  /**
   * Extra where-clause for list/progress queries, from the caller's role.
   * An empty `in` list matches nothing (Prisma renders it as false),
   * which is what a teacher with no classes (or a student/parent with no
   * linked enrolments) should see.
   */
  private async scopeWhere(actor: AuthenticatedUser): Promise<Prisma.SyllabusWhereInput> {
    if (actor.role === 'TEACHER') {
      return { classId: { in: await this.teacherClassIds(actor.id) } };
    }
    if (actor.role === 'STUDENT' || actor.role === 'PARENT') {
      return { classId: { in: await this.ownClassIds(actor) } };
    }
    return {};
  }

  /** May the actor write to a syllabus for this class + subject? */
  private async canWrite(actor: AuthenticatedUser, classId: string, subjectId: string): Promise<boolean> {
    if ((STAFF_ADMINS as readonly string[]).includes(actor.role)) return true;
    if (actor.role !== 'TEACHER') return false;
    const [assigned, classTeacher] = await Promise.all([
      this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId, subjectId } },
        select: { teacherId: true },
      }),
      this.prisma.section.findFirst({
        where: { classId, classTeacherId: actor.id, deletedAt: null },
        select: { id: true },
      }),
    ]);
    return assigned?.teacherId === actor.id || classTeacher !== null;
  }

  private assertCanRead(actor: AuthenticatedUser): void {
    if (actor.role === 'ACCOUNTANT') {
      throw new ForbiddenException('Accountants do not have access to the syllabus');
    }
  }

  /** Load a syllabus the caller is allowed to read, or 404. */
  private async requireReadableSyllabus(actor: AuthenticatedUser, id: string): Promise<SyllabusRow> {
    this.assertCanRead(actor);
    const syllabus = await this.prisma.syllabus.findFirst({
      where: { id, deletedAt: null },
      include: SYLLABUS_INCLUDE,
    });
    if (!syllabus) throw new NotFoundException('Syllabus not found');
    if ((STAFF_ADMINS as readonly string[]).includes(actor.role)) return syllabus;
    const allowedClassIds =
      actor.role === 'TEACHER' ? await this.teacherClassIds(actor.id) : await this.ownClassIds(actor);
    if (!allowedClassIds.includes(syllabus.classId)) {
      throw new NotFoundException('Syllabus not found');
    }
    return syllabus;
  }

  /** Load a syllabus the caller is allowed to write to, or 403/404. */
  private async requireWritableSyllabus(actor: AuthenticatedUser, id: string): Promise<SyllabusRow> {
    const syllabus = await this.requireReadableSyllabus(actor, id);
    if (!(await this.canWrite(actor, syllabus.classId, syllabus.subjectId))) {
      throw new ForbiddenException('You can only edit syllabi for your own class-subjects');
    }
    return syllabus;
  }

  // ── Mapping ─────────────────────────────────────────────────────────────

  private toPublicTopic(topic: SyllabusTopic & { completedBy?: { firstName: string; lastName: string } | null }): PublicSyllabusTopic {
    return {
      id: topic.id,
      syllabusId: topic.syllabusId,
      title: topic.title,
      description: topic.description,
      sequence: topic.sequence,
      status: topic.status as SyllabusTopicStatus,
      plannedStartDate: topic.plannedStartDate ? topic.plannedStartDate.toISOString().slice(0, 10) : null,
      plannedEndDate: topic.plannedEndDate ? topic.plannedEndDate.toISOString().slice(0, 10) : null,
      completedAt: topic.completedAt ? topic.completedAt.toISOString() : null,
      completedById: topic.completedById,
      completedByName: topic.completedBy ? `${topic.completedBy.firstName} ${topic.completedBy.lastName}` : null,
      createdAt: topic.createdAt.toISOString(),
      updatedAt: topic.updatedAt.toISOString(),
    };
  }

  private toPublicAttachment(
    row: { id: string; syllabusId: string; title: string; description: string | null; fileId: string | null; createdAt: Date; updatedAt: Date; file?: { originalName: string; mimeType: string; sizeBytes: number } | null },
  ): PublicSyllabusAttachment {
    return {
      id: row.id,
      syllabusId: row.syllabusId,
      title: row.title,
      description: row.description,
      fileId: row.fileId,
      fileName: row.file?.originalName ?? null,
      mimeType: row.file?.mimeType ?? null,
      sizeBytes: row.file?.sizeBytes ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toPublicSyllabus(row: SyllabusRow): PublicSyllabus {
    return {
      id: row.id,
      classId: row.classId,
      className: row.class.name,
      subjectId: row.subjectId,
      subjectName: row.subject.name,
      subjectCode: row.subject.code,
      termId: row.termId,
      termName: row.term.name,
      academicYearId: row.term.academicYearId,
      academicYearName: row.term.academicYear.name,
      title: row.title,
      description: row.description,
      objectives: row.objectives,
      progress: progressFromTopics(row.topics),
      topics: row.topics.map((t) => this.toPublicTopic(t)),
      attachments: row.attachments.map((a) => this.toPublicAttachment(a)),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  // ── Syllabi ─────────────────────────────────────────────────────────────

  async create(actor: AuthenticatedUser, dto: CreateSyllabusDto): Promise<PublicSyllabus> {
    this.assertCanRead(actor);
    if (!(await this.canWrite(actor, dto.classId, dto.subjectId))) {
      throw new ForbiddenException('You can only create syllabi for your own class-subjects');
    }
    const [cls, subject, term, assignment] = await Promise.all([
      this.prisma.class.findFirst({ where: { id: dto.classId, deletedAt: null } }),
      this.prisma.subject.findFirst({ where: { id: dto.subjectId, deletedAt: null } }),
      this.prisma.term.findUnique({ where: { id: dto.termId } }),
      this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId: dto.classId, subjectId: dto.subjectId } },
      }),
    ]);
    if (!cls) throw new NotFoundException('Class not found');
    if (!subject) throw new NotFoundException('Subject not found');
    if (!term) throw new NotFoundException('Term not found');
    if (!assignment) {
      throw new BadRequestException('This subject is not assigned to the class');
    }
    const existing = await this.prisma.syllabus.findFirst({
      where: { classId: dto.classId, subjectId: dto.subjectId, termId: dto.termId, deletedAt: null },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('A syllabus already exists for this class, subject and term');
    }
    const created = await this.prisma.syllabus.create({
      data: {
        classId: dto.classId,
        subjectId: dto.subjectId,
        termId: dto.termId,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        objectives: dto.objectives?.trim() || null,
        createdById: actor.id,
      },
      include: SYLLABUS_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_CREATED',
      entityType: 'Syllabus',
      entityId: created.id,
      after: { classId: dto.classId, subjectId: dto.subjectId, termId: dto.termId, title: created.title },
    });
    return this.toPublicSyllabus(created);
  }

  async list(
    actor: AuthenticatedUser,
    query: SyllabusQueryDto,
  ): Promise<{ data: PublicSyllabus[]; meta: { total: number; page: number; pageSize: number } }> {
    this.assertCanRead(actor);
    const scope = await this.scopeWhere(actor);
    const where: Prisma.SyllabusWhereInput = { deletedAt: null };
    // Intersect the requested class with the caller's scope: asking for a
    // class outside the scope returns nothing, not the caller's own classes.
    const scopeClassIds =
      scope.classId && typeof scope.classId === 'object' && 'in' in scope.classId
        ? (scope.classId.in as string[])
        : null;
    if (query.classId) {
      if (scopeClassIds && !scopeClassIds.includes(query.classId)) {
        return { data: [], meta: { total: 0, page: query.page, pageSize: query.pageSize } };
      }
      where.classId = query.classId;
    } else if (scopeClassIds) {
      where.classId = { in: scopeClassIds };
    }
    if (query.subjectId) where.subjectId = query.subjectId;
    if (query.termId) where.termId = query.termId;
    if (query.search) {
      where.title = { contains: query.search, mode: 'insensitive' };
    }
    const [total, rows] = await Promise.all([
      this.prisma.syllabus.count({ where }),
      this.prisma.syllabus.findMany({
        where,
        include: SYLLABUS_INCLUDE,
        orderBy: query.sort === 'title' ? { title: query.order } : { createdAt: query.order },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      data: rows.map((r) => this.toPublicSyllabus(r)),
      meta: { total, page: query.page, pageSize: query.pageSize },
    };
  }

  async getById(actor: AuthenticatedUser, id: string): Promise<PublicSyllabus> {
    const syllabus = await this.requireReadableSyllabus(actor, id);
    return this.toPublicSyllabus(syllabus);
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateSyllabusDto): Promise<PublicSyllabus> {
    const syllabus = await this.requireWritableSyllabus(actor, id);
    const data: Prisma.SyllabusUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.objectives !== undefined) data.objectives = dto.objectives?.trim() || null;
    const updated = await this.prisma.syllabus.update({
      where: { id },
      data,
      include: SYLLABUS_INCLUDE,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_UPDATED',
      entityType: 'Syllabus',
      entityId: id,
      before: { title: syllabus.title },
      after: { title: updated.title },
    });
    return this.toPublicSyllabus(updated);
  }

  /** Soft-delete only — the syllabus and its topic history stay in the database. Admin-only. */
  async remove(actor: AuthenticatedUser, id: string): Promise<void> {
    if (!(STAFF_ADMINS as readonly string[]).includes(actor.role)) {
      throw new ForbiddenException('Only Super Admin and Admin can delete a syllabus');
    }
    const syllabus = await this.requireReadableSyllabus(actor, id);
    await this.prisma.syllabus.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_DELETED',
      entityType: 'Syllabus',
      entityId: id,
      before: { title: syllabus.title, classId: syllabus.classId, subjectId: syllabus.subjectId },
      after: { deleted: true },
    });
  }

  // ── Topics ──────────────────────────────────────────────────────────────

  async addTopic(
    actor: AuthenticatedUser,
    syllabusId: string,
    dto: CreateSyllabusTopicDto,
  ): Promise<PublicSyllabusTopic> {
    const syllabus = await this.requireWritableSyllabus(actor, syllabusId);
    const dateError = validatePlannedDates(dto.plannedStartDate, dto.plannedEndDate);
    if (dateError) throw new BadRequestException(dateError);
    const created = await this.prisma.$transaction(async (tx) => {
      const maxSequence = await tx.syllabusTopic.aggregate({
        where: { syllabusId },
        _max: { sequence: true },
      });
      const last = maxSequence._max.sequence ?? 0;
      let sequence = dto.sequence ?? last + 1;
      if (sequence > last + 1) sequence = last + 1;
      if (dto.sequence !== undefined && dto.sequence <= last) {
        // Inserting in the middle: shift everything from that position up
        // by one. Two passes via a +1000 offset — a single
        // `increment: 1` updateMany trips the unique (syllabusId,
        // sequence) constraint mid-update (1→2 collides with the existing
        // 2 before that row moves to 3).
        await tx.syllabusTopic.updateMany({
          where: { syllabusId, sequence: { gte: dto.sequence } },
          data: { sequence: { increment: 1000 } },
        });
        await tx.syllabusTopic.updateMany({
          where: { syllabusId, sequence: { gte: 1000 + dto.sequence } },
          data: { sequence: { decrement: 999 } },
        });
      }
      return tx.syllabusTopic.create({
        data: {
          syllabusId,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          sequence,
          plannedStartDate: dto.plannedStartDate ? new Date(dto.plannedStartDate) : null,
          plannedEndDate: dto.plannedEndDate ? new Date(dto.plannedEndDate) : null,
          createdById: actor.id,
        },
        include: { completedBy: true },
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_TOPIC_CREATED',
      entityType: 'SyllabusTopic',
      entityId: created.id,
      after: { syllabusId, title: created.title, sequence: created.sequence },
    });
    return this.toPublicTopic(created);
  }

  async updateTopic(
    actor: AuthenticatedUser,
    syllabusId: string,
    topicId: string,
    dto: UpdateSyllabusTopicDto,
  ): Promise<PublicSyllabusTopic> {
    const syllabus = await this.requireWritableSyllabus(actor, syllabusId);
    const topic = syllabus.topics.find((t) => t.id === topicId);
    if (!topic) throw new NotFoundException('Topic not found');
    const start = dto.plannedStartDate !== undefined ? dto.plannedStartDate : topic.plannedStartDate?.toISOString().slice(0, 10) ?? null;
    const end = dto.plannedEndDate !== undefined ? dto.plannedEndDate : topic.plannedEndDate?.toISOString().slice(0, 10) ?? null;
    const dateError = validatePlannedDates(start, end);
    if (dateError) throw new BadRequestException(dateError);
    const data: Prisma.SyllabusTopicUpdateInput = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.plannedStartDate !== undefined) {
      data.plannedStartDate = dto.plannedStartDate ? new Date(dto.plannedStartDate) : null;
    }
    if (dto.plannedEndDate !== undefined) {
      data.plannedEndDate = dto.plannedEndDate ? new Date(dto.plannedEndDate) : null;
    }
    const updated = await this.prisma.syllabusTopic.update({
      where: { id: topicId },
      data,
      include: { completedBy: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_TOPIC_UPDATED',
      entityType: 'SyllabusTopic',
      entityId: topicId,
      before: { title: topic.title, status: topic.status },
      after: { title: updated.title },
    });
    return this.toPublicTopic(updated);
  }

  async deleteTopic(actor: AuthenticatedUser, syllabusId: string, topicId: string): Promise<void> {
    const syllabus = await this.requireWritableSyllabus(actor, syllabusId);
    const topic = syllabus.topics.find((t) => t.id === topicId);
    if (!topic) throw new NotFoundException('Topic not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.syllabusTopic.delete({ where: { id: topicId } });
      // Keep the sequence contiguous: renumber the topics that followed it.
      const following = await tx.syllabusTopic.findMany({
        where: { syllabusId, sequence: { gt: topic.sequence } },
        orderBy: { sequence: 'asc' },
        select: { id: true, sequence: true },
      });
      for (const row of following) {
        await tx.syllabusTopic.update({ where: { id: row.id }, data: { sequence: row.sequence - 1 } });
      }
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_TOPIC_DELETED',
      entityType: 'SyllabusTopic',
      entityId: topicId,
      before: { syllabusId, title: topic.title, sequence: topic.sequence, status: topic.status },
      after: { deleted: true },
    });
  }

  async reorderTopics(
    actor: AuthenticatedUser,
    syllabusId: string,
    dto: ReorderSyllabusTopicsDto,
  ): Promise<PublicSyllabusTopic[]> {
    const syllabus = await this.requireWritableSyllabus(actor, syllabusId);
    const error = validateReorder(
      syllabus.topics.map((t) => t.id),
      dto.topicIds,
    );
    if (error) throw new BadRequestException(error);
    const before = syllabus.topics.map((t) => `${t.sequence}:${t.title}`).join(', ');
    await this.prisma.$transaction(async (tx) => {
      // Update in two passes via a temporary offset so the unique
      // (syllabusId, sequence) constraint never collides mid-transaction.
      for (let i = 0; i < dto.topicIds.length; i++) {
        await tx.syllabusTopic.update({
          where: { id: dto.topicIds[i] },
          data: { sequence: 1000 + i + 1 },
        });
      }
      for (let i = 0; i < dto.topicIds.length; i++) {
        await tx.syllabusTopic.update({
          where: { id: dto.topicIds[i] },
          data: { sequence: i + 1 },
        });
      }
    });
    const topics = await this.prisma.syllabusTopic.findMany({
      where: { syllabusId },
      orderBy: { sequence: 'asc' },
      include: { completedBy: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_TOPICS_REORDERED',
      entityType: 'Syllabus',
      entityId: syllabusId,
      before: { order: before },
      after: { order: topics.map((t) => `${t.sequence}:${t.title}`).join(', ') },
    });
    return topics.map((t) => this.toPublicTopic(t));
  }

  /**
   * Set a topic's status. DONE records who completed it and when; moving
   * off DONE clears both. Every change is audit-logged.
   */
  async setTopicStatus(
    actor: AuthenticatedUser,
    syllabusId: string,
    topicId: string,
    dto: SetSyllabusTopicStatusDto,
  ): Promise<PublicSyllabusTopic> {
    const syllabus = await this.requireWritableSyllabus(actor, syllabusId);
    const topic = syllabus.topics.find((t) => t.id === topicId);
    if (!topic) throw new NotFoundException('Topic not found');
    const done = dto.status === 'DONE';
    const updated = await this.prisma.syllabusTopic.update({
      where: { id: topicId },
      data: {
        status: dto.status,
        completedAt: done ? new Date() : null,
        completedById: done ? actor.id : null,
      },
      include: { completedBy: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_TOPIC_STATUS_CHANGED',
      entityType: 'SyllabusTopic',
      entityId: topicId,
      before: { status: topic.status },
      after: { status: updated.status, completedById: updated.completedById },
    });
    return this.toPublicTopic(updated);
  }

  // ── Progress overview ───────────────────────────────────────────────────

  /**
   * One row per class-subject-term in scope: the syllabus (if any) with
   * its derived completion. Class-subjects with no syllabus yet are
   * shown with syllabusId null and 0 topics, so the overview doubles as
   * a "what is missing" list.
   */
  async progressOverview(actor: AuthenticatedUser, query: SyllabusProgressQueryDto): Promise<ClassSubjectProgress[]> {
    this.assertCanRead(actor);
    let termIds: string[];
    if (query.termId) {
      termIds = [query.termId];
    } else {
      const year = query.academicYearId
        ? await this.prisma.academicYear.findUnique({ where: { id: query.academicYearId } })
        : await this.currentAcademicYear();
      if (!year) throw new NotFoundException('Academic year not found');
      const terms = await this.prisma.term.findMany({
        where: { academicYearId: year.id },
        orderBy: { sequence: 'asc' },
        select: { id: true },
      });
      termIds = terms.map((t) => t.id);
    }
    if (termIds.length === 0) return [];

    const scope = await this.scopeWhere(actor);
    const classWhere: Prisma.ClassWhereInput = { deletedAt: null };
    // Intersect the requested class with the caller's scope: asking for a
    // class outside the scope returns nothing, not the caller's own classes.
    const scopeClassIds =
      scope.classId && typeof scope.classId === 'object' && 'in' in scope.classId
        ? (scope.classId.in as string[])
        : null;
    if (query.classId) {
      if (scopeClassIds && !scopeClassIds.includes(query.classId)) return [];
      classWhere.id = query.classId;
    } else if (scopeClassIds) {
      classWhere.id = { in: scopeClassIds };
    }

    const classes = await this.prisma.class.findMany({
      where: classWhere,
      include: {
        classSubjects: { include: { subject: true } },
        syllabi: {
          where: { termId: { in: termIds }, deletedAt: null },
          include: { topics: { select: { status: true } } },
        },
      },
      orderBy: { level: 'asc' },
    });
    const terms = await this.prisma.term.findMany({
      where: { id: { in: termIds } },
      orderBy: { sequence: 'asc' },
      select: { id: true, name: true },
    });

    const rows: ClassSubjectProgress[] = [];
    for (const cls of classes) {
      for (const cs of cls.classSubjects) {
        for (const term of terms) {
          const syllabus = cls.syllabi.find(
            (s) => s.subjectId === cs.subjectId && s.termId === term.id,
          );
          const progress = syllabus
            ? progressFromTopics(syllabus.topics)
            : { totalTopics: 0, completedTopics: 0, inProgressTopics: 0, percent: 0 };
          rows.push({
            classId: cls.id,
            className: cls.name,
            subjectId: cs.subjectId,
            subjectName: cs.subject.name,
            subjectCode: cs.subject.code,
            syllabusId: syllabus?.id ?? null,
            totalTopics: progress.totalTopics,
            completedTopics: progress.completedTopics,
            inProgressTopics: progress.inProgressTopics,
            percent: progress.percent,
          });
        }
      }
    }
    return rows;
  }

  // ── Attachments ─────────────────────────────────────────────────────────

  private validateFile(file: Express.Multer.File): void {
    if (!file) throw new BadRequestException('No file was uploaded');
    if (file.size > this.maxFileBytes) {
      throw new BadRequestException(
        `File is too large (max ${this.maxFileBytes / (1024 * 1024)} MB)`,
      );
    }
    if (!ALLOWED_SYLLABUS_MIME_TYPES[file.mimetype]) {
      throw new BadRequestException(`File type ${file.mimetype} is not allowed`);
    }
  }

  async uploadAttachment(
    actor: AuthenticatedUser,
    syllabusId: string,
    title: string,
    description: string | undefined,
    file: Express.Multer.File,
  ): Promise<PublicSyllabusAttachment> {
    const syllabus = await this.requireWritableSyllabus(actor, syllabusId);
    this.validateFile(file);
    const ext = ALLOWED_SYLLABUS_MIME_TYPES[file.mimetype];
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `syllabus/${syllabusId}/${randomUUID()}-${safeName}`;
    const filePath = path.join(this.uploadsDir, storageKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, file.buffer);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const fileObject = await tx.fileObject.create({
          data: {
            storageKey,
            originalName: file.originalname,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            uploadedById: actor.id,
          },
        });
        return tx.syllabusAttachment.create({
          data: {
            syllabusId,
            title: title.trim(),
            description: description?.trim() || null,
            fileId: fileObject.id,
            createdById: actor.id,
          },
          include: { file: true },
        });
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'SYLLABUS_ATTACHMENT_UPLOADED',
        entityType: 'SyllabusAttachment',
        entityId: created.id,
        after: { syllabusId, title, fileName: file.originalname, sizeBytes: file.size },
      });
      return this.toPublicAttachment(created);
    } catch (err) {
      // Roll back the file if the database write failed.
      await fs.unlink(filePath).catch(() => undefined);
      throw err;
    }
  }

  async downloadAttachment(
    actor: AuthenticatedUser,
    syllabusId: string,
    attachmentId: string,
  ): Promise<DownloadableFile> {
    await this.requireReadableSyllabus(actor, syllabusId);
    const attachment = await this.prisma.syllabusAttachment.findFirst({
      where: { id: attachmentId, syllabusId },
      include: { file: true },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');
    if (!attachment.file) throw new BadRequestException('This attachment has no file yet');
    const filePath = path.join(this.uploadsDir, attachment.file.storageKey);
    await fs.access(filePath).catch(() => {
      throw new NotFoundException('The stored file is missing');
    });
    return {
      filePath,
      fileName: attachment.file.originalName,
      mimeType: attachment.file.mimeType,
      sizeBytes: attachment.file.sizeBytes,
    };
  }

  /**
   * Remove an attachment. Only the attachment row is deleted — the
   * FileObject row and the file on disk are kept (Module 7 receipt
   * precedent: uploaded files are evidence, never deleted).
   */
  async deleteAttachment(actor: AuthenticatedUser, syllabusId: string, attachmentId: string): Promise<void> {
    await this.requireWritableSyllabus(actor, syllabusId);
    const attachment = await this.prisma.syllabusAttachment.findFirst({
      where: { id: attachmentId, syllabusId },
      include: { file: true },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');
    await this.prisma.syllabusAttachment.delete({ where: { id: attachmentId } });
    await this.audit.write({
      actorId: actor.id,
      action: 'SYLLABUS_ATTACHMENT_DELETED',
      entityType: 'SyllabusAttachment',
      entityId: attachmentId,
      before: { syllabusId, title: attachment.title, fileName: attachment.file?.originalName ?? null },
      after: { deleted: true, fileKept: true },
    });
  }
}
