import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  AssignSubjectDto,
  CreateClassDto,
  CreateSectionDto,
  CreateSubjectDto,
  UpdateClassDto,
  UpdateClassSubjectDto,
  UpdateSectionDto,
  UpdateSubjectDto,
} from './dto/students.dto';
import type { PublicClass, PublicSubject } from '@sms/shared';

/** Section shape as embedded in PublicClass (shared contract). */
export type PublicSection = PublicClass['sections'][number];
/** Class-subject assignment as embedded in PublicClass (shared contract). */
export type PublicClassSubject = PublicClass['subjects'][number];

type ClassRow = Prisma.ClassGetPayload<{
  include: {
    academicYear: true;
    sections: { include: { classTeacher: true } };
    classSubjects: { include: { subject: true; teacher: true } };
  };
}>;

type SectionRow = Prisma.SectionGetPayload<{ include: { classTeacher: true } }>;

type ClassSubjectRow = Prisma.ClassSubjectGetPayload<{
  include: { subject: true; teacher: true };
}>;

function toPublicSection(s: SectionRow, studentCount: number): PublicSection {
  return {
    id: s.id,
    name: s.name,
    capacity: s.capacity,
    classTeacherId: s.classTeacherId,
    classTeacherName: s.classTeacher ? `${s.classTeacher.firstName} ${s.classTeacher.lastName}` : null,
    studentCount,
  };
}

function toPublicClassSubject(row: ClassSubjectRow): PublicClassSubject {
  return {
    subjectId: row.subjectId,
    subjectName: row.subject.name,
    subjectCode: row.subject.code,
    teacherId: row.teacherId,
    teacherName: row.teacher ? `${row.teacher.firstName} ${row.teacher.lastName}` : null,
    maxMarks: row.maxMarks,
    passMarks: row.passMarks,
  };
}

function toPublicSubject(row: { id: string; name: string; code: string; isCore: boolean }): PublicSubject {
  return { id: row.id, name: row.name, code: row.code, isCore: row.isCore };
}

const CLASS_WRITERS = ['SUPER_ADMIN', 'ADMIN'] as const;

/**
 * Classes, sections and subjects (architecture Schema A). Classes belong to
 * one academic year; a new year means new class rows, so enrolment history
 * is never rewritten. Soft-delete only.
 *
 * ClassSubject has a composite key (classId, subjectId) — no surrogate id —
 * so assignments are addressed by subjectId within a class.
 */
@Injectable()
export class ClassesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private assertCanWrite(actor: AuthenticatedUser): void {
    if (!CLASS_WRITERS.includes(actor.role as (typeof CLASS_WRITERS)[number])) {
      throw new ForbiddenException('Only Super Admin and Admin manage classes');
    }
  }

  private async currentYearId(): Promise<string> {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('No current academic year is configured');
    return year.id;
  }

  private async requireTeacher(userId: string): Promise<void> {
    const user = await this.prisma.user.findFirst({ where: { id: userId, deletedAt: null } });
    if (!user) throw new NotFoundException('Teacher not found');
    if (user.role !== 'TEACHER') throw new BadRequestException('Only a user with the Teacher role can be assigned here');
  }

  private readonly classInclude = {
    academicYear: true,
    sections: { where: { deletedAt: null }, include: { classTeacher: true } },
    classSubjects: { include: { subject: true, teacher: true } },
  } satisfies Prisma.ClassInclude;

  /** Active-enrolment counts per section, for one class. */
  private async sectionCounts(classId: string): Promise<Map<string, number>> {
    const rows = await this.prisma.enrollment.groupBy({
      by: ['sectionId'],
      where: { classId, status: 'ACTIVE' },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.sectionId, r._count._all]));
  }

  private async toPublicClass(c: ClassRow): Promise<PublicClass> {
    const counts = await this.sectionCounts(c.id);
    const studentCount = await this.prisma.enrollment.count({
      where: { classId: c.id, status: 'ACTIVE' },
    });
    return {
      id: c.id,
      name: c.name,
      level: c.level,
      academicYearId: c.academicYearId,
      academicYearName: c.academicYear.name,
      sections: [...c.sections]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((s) => toPublicSection(s, counts.get(s.id) ?? 0)),
      subjects: [...c.classSubjects]
        .sort((a, b) => a.subject.name.localeCompare(b.subject.name))
        .map(toPublicClassSubject),
      studentCount,
    };
  }

  // ── Classes ─────────────────────────────────────────────────────────────

  async listClasses(academicYearId?: string): Promise<PublicClass[]> {
    const yearId = academicYearId ?? (await this.currentYearId());
    const rows = await this.prisma.class.findMany({
      where: { academicYearId: yearId, deletedAt: null },
      include: this.classInclude,
      orderBy: { level: 'asc' },
    });
    const out: PublicClass[] = [];
    for (const row of rows) out.push(await this.toPublicClass(row));
    return out;
  }

  async getClass(id: string): Promise<PublicClass> {
    const row = await this.prisma.class.findFirst({ where: { id, deletedAt: null }, include: this.classInclude });
    if (!row) throw new NotFoundException('Class not found');
    return this.toPublicClass(row);
  }

  async createClass(actor: AuthenticatedUser, dto: CreateClassDto): Promise<PublicClass> {
    this.assertCanWrite(actor);
    const yearId = dto.academicYearId ?? (await this.currentYearId());
    const year = await this.prisma.academicYear.findUnique({ where: { id: yearId } });
    if (!year) throw new NotFoundException('Academic year not found');
    const clash = await this.prisma.class.findFirst({
      where: { name: dto.name, academicYearId: yearId, deletedAt: null },
    });
    if (clash) throw new ConflictException(`A class named ${dto.name} already exists in ${year.name}`);
    const created = await this.prisma.class.create({
      data: {
        name: dto.name,
        level: dto.level,
        academicYearId: yearId,
        createdById: actor.id,
        sections:
          dto.sections && dto.sections.length > 0
            ? {
                create: dto.sections.map((name) => ({
                  name,
                  capacity: 30,
                  createdById: actor.id,
                })),
              }
            : undefined,
      },
      include: this.classInclude,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'CLASS_CREATED',
      entityType: 'Class',
      entityId: created.id,
      after: { name: dto.name, level: dto.level, academicYearId: yearId },
    });
    return this.toPublicClass(created);
  }

  async updateClass(actor: AuthenticatedUser, id: string, dto: UpdateClassDto): Promise<PublicClass> {
    this.assertCanWrite(actor);
    const target = await this.prisma.class.findFirst({ where: { id, deletedAt: null } });
    if (!target) throw new NotFoundException('Class not found');
    if (dto.name && dto.name !== target.name) {
      const clash = await this.prisma.class.findFirst({
        where: { name: dto.name, academicYearId: target.academicYearId, deletedAt: null, id: { not: id } },
      });
      if (clash) throw new ConflictException(`A class named ${dto.name} already exists in this academic year`);
    }
    const updated = await this.prisma.class.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.level !== undefined ? { level: dto.level } : {}),
      },
      include: this.classInclude,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'CLASS_UPDATED',
      entityType: 'Class',
      entityId: id,
      before: { name: target.name, level: target.level },
      after: { name: updated.name, level: updated.level },
    });
    return this.toPublicClass(updated);
  }

  async deleteClass(actor: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanWrite(actor);
    const target = await this.prisma.class.findFirst({ where: { id, deletedAt: null } });
    if (!target) throw new NotFoundException('Class not found');
    const enrolments = await this.prisma.enrollment.count({ where: { classId: id } });
    if (enrolments > 0) {
      throw new BadRequestException('This class has student enrolments and cannot be deleted');
    }
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.class.update({ where: { id }, data: { deletedAt: now, deletedById: actor.id } }),
      this.prisma.section.updateMany({ where: { classId: id, deletedAt: null }, data: { deletedAt: now, deletedById: actor.id } }),
    ]);
    await this.audit.write({
      actorId: actor.id,
      action: 'CLASS_DELETED',
      entityType: 'Class',
      entityId: id,
      before: { name: target.name },
      after: { deleted: true },
    });
  }

  // ── Sections ────────────────────────────────────────────────────────────

  async listSections(classId: string): Promise<PublicSection[]> {
    const target = await this.prisma.class.findFirst({ where: { id: classId, deletedAt: null }, select: { id: true } });
    if (!target) throw new NotFoundException('Class not found');
    const rows = await this.prisma.section.findMany({
      where: { classId, deletedAt: null },
      include: { classTeacher: true },
      orderBy: { name: 'asc' },
    });
    const counts = await this.sectionCounts(classId);
    return rows.map((s) => toPublicSection(s, counts.get(s.id) ?? 0));
  }

  async createSection(actor: AuthenticatedUser, classId: string, dto: CreateSectionDto): Promise<PublicSection> {
    this.assertCanWrite(actor);
    const target = await this.prisma.class.findFirst({ where: { id: classId, deletedAt: null } });
    if (!target) throw new NotFoundException('Class not found');
    const clash = await this.prisma.section.findFirst({
      where: { name: dto.name, classId, deletedAt: null },
    });
    if (clash) throw new ConflictException(`Section ${dto.name} already exists in this class`);
    if (dto.classTeacherId) await this.requireTeacher(dto.classTeacherId);
    const created = await this.prisma.section.create({
      data: {
        name: dto.name,
        capacity: dto.capacity ?? 30,
        classId,
        classTeacherId: dto.classTeacherId ?? null,
        createdById: actor.id,
      },
      include: { classTeacher: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SECTION_CREATED',
      entityType: 'Section',
      entityId: created.id,
      after: { name: dto.name, classId, capacity: created.capacity },
    });
    return toPublicSection(created, 0);
  }

  async updateSection(
    actor: AuthenticatedUser,
    classId: string,
    sectionId: string,
    dto: UpdateSectionDto,
  ): Promise<PublicSection> {
    this.assertCanWrite(actor);
    const target = await this.prisma.section.findFirst({ where: { id: sectionId, classId, deletedAt: null } });
    if (!target) throw new NotFoundException('Section not found');
    if (dto.name && dto.name !== target.name) {
      const clash = await this.prisma.section.findFirst({
        where: { name: dto.name, classId, deletedAt: null, id: { not: sectionId } },
      });
      if (clash) throw new ConflictException(`Section ${dto.name} already exists in this class`);
    }
    if (dto.classTeacherId) await this.requireTeacher(dto.classTeacherId);
    const updated = await this.prisma.section.update({
      where: { id: sectionId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
        ...(dto.classTeacherId !== undefined ? { classTeacherId: dto.classTeacherId } : {}),
      },
      include: { classTeacher: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SECTION_UPDATED',
      entityType: 'Section',
      entityId: sectionId,
      before: { name: target.name, capacity: target.capacity },
      after: { name: updated.name, capacity: updated.capacity },
    });
    const counts = await this.sectionCounts(classId);
    return toPublicSection(updated, counts.get(sectionId) ?? 0);
  }

  async deleteSection(actor: AuthenticatedUser, classId: string, sectionId: string): Promise<void> {
    this.assertCanWrite(actor);
    const target = await this.prisma.section.findFirst({ where: { id: sectionId, classId, deletedAt: null } });
    if (!target) throw new NotFoundException('Section not found');
    const enrolments = await this.prisma.enrollment.count({ where: { sectionId } });
    if (enrolments > 0) {
      throw new BadRequestException('This section has student enrolments and cannot be deleted');
    }
    await this.prisma.section.update({
      where: { id: sectionId },
      data: { deletedAt: new Date(), deletedById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SECTION_DELETED',
      entityType: 'Section',
      entityId: sectionId,
      before: { name: target.name, classId },
      after: { deleted: true },
    });
  }

  // ── Subjects ────────────────────────────────────────────────────────────

  async listSubjects(): Promise<PublicSubject[]> {
    const rows = await this.prisma.subject.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
    });
    return rows.map(toPublicSubject);
  }

  async createSubject(actor: AuthenticatedUser, dto: CreateSubjectDto): Promise<PublicSubject> {
    this.assertCanWrite(actor);
    const clash = await this.prisma.subject.findUnique({ where: { code: dto.code } });
    if (clash) throw new ConflictException(`A subject with code ${dto.code} already exists`);
    const created = await this.prisma.subject.create({
      data: { name: dto.name, code: dto.code, isCore: dto.isCore ?? true, createdById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SUBJECT_CREATED',
      entityType: 'Subject',
      entityId: created.id,
      after: { name: dto.name, code: dto.code, isCore: created.isCore },
    });
    return toPublicSubject(created);
  }

  async updateSubject(actor: AuthenticatedUser, id: string, dto: UpdateSubjectDto): Promise<PublicSubject> {
    this.assertCanWrite(actor);
    const target = await this.prisma.subject.findFirst({ where: { id, deletedAt: null } });
    if (!target) throw new NotFoundException('Subject not found');
    if (dto.code && dto.code !== target.code) {
      const clash = await this.prisma.subject.findUnique({ where: { code: dto.code } });
      if (clash) throw new ConflictException(`A subject with code ${dto.code} already exists`);
    }
    const updated = await this.prisma.subject.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.code !== undefined ? { code: dto.code } : {}),
        ...(dto.isCore !== undefined ? { isCore: dto.isCore } : {}),
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SUBJECT_UPDATED',
      entityType: 'Subject',
      entityId: id,
      before: { name: target.name, code: target.code, isCore: target.isCore },
      after: { name: updated.name, code: updated.code, isCore: updated.isCore },
    });
    return toPublicSubject(updated);
  }

  async deleteSubject(actor: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanWrite(actor);
    const target = await this.prisma.subject.findFirst({ where: { id, deletedAt: null } });
    if (!target) throw new NotFoundException('Subject not found');
    const assignments = await this.prisma.classSubject.count({ where: { subjectId: id } });
    if (assignments > 0) {
      throw new BadRequestException('This subject is assigned to classes and cannot be deleted');
    }
    await this.prisma.subject.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: actor.id },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SUBJECT_DELETED',
      entityType: 'Subject',
      entityId: id,
      before: { name: target.name, code: target.code },
      after: { deleted: true },
    });
  }

  // ── Class ↔ subject assignments ─────────────────────────────────────────

  async listClassSubjects(classId: string): Promise<PublicClassSubject[]> {
    const target = await this.prisma.class.findFirst({ where: { id: classId, deletedAt: null }, select: { id: true } });
    if (!target) throw new NotFoundException('Class not found');
    const rows = await this.prisma.classSubject.findMany({
      where: { classId },
      include: { subject: true, teacher: true },
      orderBy: { subject: { name: 'asc' } },
    });
    return rows.map(toPublicClassSubject);
  }

  async assignSubject(
    actor: AuthenticatedUser,
    classId: string,
    dto: AssignSubjectDto,
  ): Promise<PublicClassSubject> {
    this.assertCanWrite(actor);
    const target = await this.prisma.class.findFirst({ where: { id: classId, deletedAt: null } });
    if (!target) throw new NotFoundException('Class not found');
    const subject = await this.prisma.subject.findFirst({ where: { id: dto.subjectId, deletedAt: null } });
    if (!subject) throw new NotFoundException('Subject not found');
    if (dto.teacherId) await this.requireTeacher(dto.teacherId);
    const existing = await this.prisma.classSubject.findUnique({
      where: { classId_subjectId: { classId, subjectId: dto.subjectId } },
      include: { subject: true, teacher: true },
    });
    const data = {
      teacherId: dto.teacherId ?? null,
      maxMarks: dto.maxMarks ?? 100,
      passMarks: dto.passMarks ?? 40,
    };
    const entityId = `${classId}:${dto.subjectId}`;
    if (existing) {
      const updated = await this.prisma.classSubject.update({
        where: { classId_subjectId: { classId, subjectId: dto.subjectId } },
        data,
        include: { subject: true, teacher: true },
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'CLASS_SUBJECT_UPDATED',
        entityType: 'ClassSubject',
        entityId,
        before: { teacherId: existing.teacherId, maxMarks: existing.maxMarks, passMarks: existing.passMarks },
        after: { teacherId: updated.teacherId, maxMarks: updated.maxMarks, passMarks: updated.passMarks },
      });
      return toPublicClassSubject(updated);
    }
    const created = await this.prisma.classSubject.create({
      data: { classId, subjectId: dto.subjectId, ...data, createdById: actor.id },
      include: { subject: true, teacher: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'CLASS_SUBJECT_ASSIGNED',
      entityType: 'ClassSubject',
      entityId,
      after: { classId, subjectId: dto.subjectId, teacherId: created.teacherId },
    });
    return toPublicClassSubject(created);
  }

  async updateClassSubject(
    actor: AuthenticatedUser,
    classId: string,
    subjectId: string,
    dto: UpdateClassSubjectDto,
  ): Promise<PublicClassSubject> {
    this.assertCanWrite(actor);
    const target = await this.prisma.classSubject.findFirst({
      where: { classId, subjectId },
      include: { subject: true, teacher: true },
    });
    if (!target) throw new NotFoundException('Class subject assignment not found');
    if (dto.teacherId) await this.requireTeacher(dto.teacherId);
    const updated = await this.prisma.classSubject.update({
      where: { classId_subjectId: { classId, subjectId } },
      data: {
        ...(dto.teacherId !== undefined ? { teacherId: dto.teacherId } : {}),
        ...(dto.maxMarks !== undefined ? { maxMarks: dto.maxMarks } : {}),
        ...(dto.passMarks !== undefined ? { passMarks: dto.passMarks } : {}),
      },
      include: { subject: true, teacher: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'CLASS_SUBJECT_UPDATED',
      entityType: 'ClassSubject',
      entityId: `${classId}:${subjectId}`,
      before: { teacherId: target.teacherId, maxMarks: target.maxMarks, passMarks: target.passMarks },
      after: { teacherId: updated.teacherId, maxMarks: updated.maxMarks, passMarks: updated.passMarks },
    });
    return toPublicClassSubject(updated);
  }

  async removeClassSubject(actor: AuthenticatedUser, classId: string, subjectId: string): Promise<void> {
    this.assertCanWrite(actor);
    const target = await this.prisma.classSubject.findFirst({
      where: { classId, subjectId },
      include: { subject: true },
    });
    if (!target) throw new NotFoundException('Class subject assignment not found');
    await this.prisma.classSubject.delete({ where: { classId_subjectId: { classId, subjectId } } });
    await this.audit.write({
      actorId: actor.id,
      action: 'CLASS_SUBJECT_REMOVED',
      entityType: 'ClassSubject',
      entityId: `${classId}:${subjectId}`,
      before: { classId, subjectId, subjectName: target.subject.name },
      after: { removed: true },
    });
  }
}
