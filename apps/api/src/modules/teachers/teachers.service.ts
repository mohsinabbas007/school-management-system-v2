import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import { Algorithm, hash } from '@node-rs/argon2';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ConfigService } from '@nestjs/config';
import { resolveUploadsDir } from '../../common/uploads-dir';
import { validateImageFile } from '../../common/image-file';
import type {
  AttendanceSummary,
  PublicAdvance,
  PublicSalaryComponent,
  PublicSalaryStructure,
  PublicTeacher,
  PublicTeacherDetail,
  QualificationInput,
  TeacherAssignmentRow,
} from '@sms/shared';
import type {
  Prisma,
  SalaryComponent,
  SalaryStructure,
  StaffProfile,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { DownloadableFile } from '../students/documents.service';
import { StudentsService } from '../students/students.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  attendancePercentage,
  isWeekdayWorking,
  parseDateString,
  toDateString,
  todayInTimezone,
} from '../attendance/attendance.service';
import { SettingsService } from '../settings/settings.service';
import type {
  CreateAdvanceDto,
  CreateSalaryStructureDto,
  CreateTeacherDto,
  TeacherAssignmentDto,
  TeacherQueryDto,
  UpdateTeacherDto,
} from './dto/teachers.dto';

/** Random 12-character temporary password satisfying the password policy. */
function generateTemporaryPassword(): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const specials = '!@#$%&*?';
  const all = upper + lower + digits + specials;
  const pick = (chars: string): string => chars.charAt(randomInt(0, chars.length));
  const out = [pick(upper), pick(lower), pick(digits), pick(specials)];
  while (out.length < 12) out.push(pick(all));
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out.join('');
}

const TEACHER_WRITERS = ['SUPER_ADMIN', 'ADMIN'] as const;

type ProfileWithUser = StaffProfile & {
  user: { firstName: string; lastName: string; email: string; phone: string | null };
};

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

/**
 * Teachers (architecture §10, §11): profiles, assignments, salary
 * structures and advances. Payroll runs and payslips live in
 * PayrollService; staff attendance in StaffAttendanceService; leave in
 * LeaveService.
 *
 * Ownership scoping is enforced here, in the service layer — never only
 * in the UI. A Teacher sees only their own profile; an Accountant reads
 * profiles (needed for payroll) but never writes them. Out-of-scope
 * teachers return 404, not 403, so one teacher's existence is never
 * leaked to another.
 */
@Injectable()
export class TeachersService {
  private readonly uploadsDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    private readonly settings: SettingsService,
    config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

  // ── Scoping helpers ─────────────────────────────────────────────────────

  /** The caller's own profile id (TEACHER role), or null. */
  async ownProfileId(actor: AuthenticatedUser): Promise<string | null> {
    if (actor.role !== 'TEACHER') return null;
    const profile = await this.prisma.staffProfile.findUnique({
      where: { userId: actor.id },
      select: { id: true },
    });
    return profile?.id ?? null;
  }

  /** Load a profile the caller is allowed to read, or 404. */
  async assertCanReadTeacher(
    actor: AuthenticatedUser,
    profileId: string,
  ): Promise<StaffProfile> {
    const profile = await this.prisma.staffProfile.findFirst({
      where: { id: profileId, deletedAt: null },
    });
    if (!profile) throw new NotFoundException('Teacher not found');
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN' || actor.role === 'ACCOUNTANT') {
      return profile;
    }
    if (actor.role === 'TEACHER') {
      if (profile.userId === actor.id) return profile;
      throw new NotFoundException('Teacher not found');
    }
    throw new NotFoundException('Teacher not found');
  }

  private assertCanWrite(actor: AuthenticatedUser): void {
    if (!TEACHER_WRITERS.includes(actor.role as (typeof TEACHER_WRITERS)[number])) {
      throw new ForbiddenException('Only Super Admin and Admin manage teachers');
    }
  }

  // ── Profiles ────────────────────────────────────────────────────────────

  async createTeacher(
    actor: AuthenticatedUser,
    dto: CreateTeacherDto,
  ): Promise<{ teacher: PublicTeacher; temporaryPassword?: string }> {
    this.assertCanWrite(actor);
    const hasUserId = Boolean(dto.userId);
    const hasLogin = Boolean(dto.createLogin);
    if (hasUserId === hasLogin) {
      throw new BadRequestException('Provide either userId or createLogin, not both');
    }

    let userId: string;
    let temporaryPassword: string | undefined;
    if (hasUserId) {
      const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
      if (!user || user.deletedAt) throw new NotFoundException('User not found');
      if (user.role !== 'TEACHER') {
        throw new BadRequestException('Teacher profiles can only be created for users with the Teacher role');
      }
      if (!user.isActive) throw new BadRequestException('Cannot create a profile for a deactivated user');
      const existing = await this.prisma.staffProfile.findUnique({ where: { userId: user.id } });
      if (existing) throw new ConflictException('This user already has a teacher profile');
      userId = user.id;
    } else {
      const login = dto.createLogin!;
      const existingUser = await this.prisma.user.findUnique({ where: { email: login.email } });
      if (existingUser && !existingUser.deletedAt) {
        throw new ConflictException(`Email ${login.email} is already used by another account`);
      }
      temporaryPassword = login.password ?? generateTemporaryPassword();
      const passwordHash = await hash(temporaryPassword, { algorithm: Algorithm.Argon2id });
      const user = await this.prisma.user.create({
        data: {
          email: login.email,
          passwordHash,
          role: 'TEACHER',
          firstName: login.firstName,
          lastName: login.lastName,
          phone: login.phone ?? null,
          mustChangePassword: !login.password,
          createdById: actor.id,
        },
      });
      userId = user.id;
    }

    const profile = await this.prisma.$transaction(async (tx) => {
      let employeeNo = dto.employeeNo?.trim();
      if (employeeNo) {
        const clash = await tx.staffProfile.findUnique({ where: { employeeNo } });
        if (clash) throw new ConflictException(`Employee number ${employeeNo} is already in use`);
      } else {
        employeeNo = await this.nextEmployeeNo(tx);
      }
      return tx.staffProfile.create({
        data: {
          userId,
          employeeNo,
          designation: dto.designation.trim(),
          qualifications: (dto.qualifications ?? []) as unknown as Prisma.InputJsonValue,
          dateOfJoining: parseDateString(dto.dateOfJoining),
          bankDetails: dto.bankDetails?.trim() || null,
          createdById: actor.id,
        },
      });
    });

    await this.audit.write({
      actorId: actor.id,
      action: 'TEACHER_CREATED',
      entityType: 'StaffProfile',
      entityId: profile.id,
      after: { employeeNo: profile.employeeNo, designation: profile.designation },
    });
    const created = await this.loadProfileWithUser(profile.id);
    return { teacher: await this.toPublicTeacher(created), temporaryPassword };
  }

  async listTeachers(
    actor: AuthenticatedUser,
    query: TeacherQueryDto,
  ): Promise<{ data: PublicTeacher[]; meta: { total: number; page: number; pageSize: number } }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where: Prisma.StaffProfileWhereInput = { deletedAt: null };

    if (actor.role === 'TEACHER') {
      // A teacher sees only their own profile.
      const ownId = await this.ownProfileId(actor);
      where.id = { in: ownId ? [ownId] : [] };
    }
    if (query.status) where.status = query.status;
    // Filters combine with AND (each filter is one AND branch, so `q`
    // and `classId` together narrow the list instead of overwriting).
    const and: Prisma.StaffProfileWhereInput[] = [];
    if (query.q) {
      const q = query.q.trim();
      and.push({
        OR: [
          { employeeNo: { contains: q, mode: 'insensitive' } },
          { user: { firstName: { contains: q, mode: 'insensitive' } } },
          { user: { lastName: { contains: q, mode: 'insensitive' } } },
          { user: { email: { contains: q, mode: 'insensitive' } } },
        ],
      });
    }
    if (query.classId) {
      and.push({
        OR: [
          { user: { classTeacherSections: { some: { classId: query.classId, deletedAt: null } } } },
          { user: { taughtSubjects: { some: { classId: query.classId } } } },
        ],
      });
    }
    if (query.subjectId) {
      and.push({ user: { taughtSubjects: { some: { subjectId: query.subjectId } } } });
    }
    if (and.length > 0) where.AND = and;

    const [rows, total] = await Promise.all([
      this.prisma.staffProfile.findMany({
        where,
        include: { user: { select: { firstName: true, lastName: true, email: true, phone: true } } },
        orderBy: [{ user: { lastName: 'asc' } }, { user: { firstName: 'asc' } }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.staffProfile.count({ where }),
    ]);
    const data = await Promise.all(rows.map((r) => this.toPublicTeacher(r)));
    return { data, meta: { total, page, pageSize } };
  }

  async getTeacher(actor: AuthenticatedUser, profileId: string): Promise<PublicTeacherDetail> {
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const withUser = await this.loadProfileWithUser(profile.id);
    const base = await this.toPublicTeacher(withUser);
    const assignments = await this.listAssignments(profile);
    const attendanceSummary = await this.attendanceSummaryThisMonth(profile.id);
    const leaveRequests = await this.prisma.leaveRequest.findMany({
      where: { staffProfileId: profile.id },
      include: {
        staffProfile: { include: { user: { select: { firstName: true, lastName: true } } } },
        decidedBy: { select: { firstName: true, lastName: true } },
      },
      orderBy: { fromDate: 'desc' },
    });
    const salaryStructures = await this.prisma.salaryStructure.findMany({
      where: { staffProfileId: profile.id },
      include: { components: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { effectiveFrom: 'desc' },
    });
    const advances = await this.prisma.salaryAdvance.findMany({
      where: { staffProfileId: profile.id },
      orderBy: { requestedAt: 'desc' },
    });
    const payslips = await this.prisma.payslip.findMany({
      where: { staffProfileId: profile.id },
      include: {
        run: { select: { month: true, year: true, status: true } },
        staffProfile: {
          include: { user: { select: { firstName: true, lastName: true } } },
        },
        payments: { where: { status: 'POSTED' }, select: { amountMinor: true } },
      },
      orderBy: [{ run: { year: 'desc' } }, { run: { month: 'desc' } }],
    });
    return {
      ...base,
      qualifications: (profile.qualifications as unknown as QualificationInput[]) ?? [],
      bankDetails: profile.bankDetails,
      assignments,
      attendanceSummary,
      leaveRequests: leaveRequests.map((r) => this.toPublicLeave(r)),
      salaryStructures: salaryStructures.map((s) => this.toPublicStructure(s)),
      advances: advances.map((a) => this.toPublicAdvance(a)),
      payslips: payslips.map((p) => this.toPublicPayslip(p)),
    };
  }

  async updateTeacher(
    actor: AuthenticatedUser,
    profileId: string,
    dto: UpdateTeacherDto,
  ): Promise<PublicTeacher> {
    this.assertCanWrite(actor);
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const data: Prisma.StaffProfileUpdateInput = {};
    if (dto.designation !== undefined) data.designation = dto.designation.trim();
    if (dto.qualifications !== undefined) {
      data.qualifications = dto.qualifications as unknown as Prisma.InputJsonValue;
    }
    if (dto.dateOfJoining !== undefined) data.dateOfJoining = parseDateString(dto.dateOfJoining);
    if (dto.bankDetails !== undefined) data.bankDetails = dto.bankDetails?.trim() || null;
    if (dto.status !== undefined) data.status = dto.status;
    const updated = await this.prisma.staffProfile.update({ where: { id: profile.id }, data });
    await this.audit.write({
      actorId: actor.id,
      action: 'TEACHER_UPDATED',
      entityType: 'StaffProfile',
      entityId: profile.id,
      before: { designation: profile.designation, status: profile.status },
      after: { designation: updated.designation, status: updated.status },
    });
    return this.toPublicTeacher(await this.loadProfileWithUser(profile.id));
  }

  async deleteTeacher(actor: AuthenticatedUser, profileId: string): Promise<void> {
    this.assertCanWrite(actor);
    const profile = await this.assertCanReadTeacher(actor, profileId);
    // Soft-delete only: the profile leaves rosters and payroll generation,
    // but payslips, attendance and leave history are kept. The login is
    // untouched — deactivate it separately in Users if the teacher leaves.
    await this.prisma.staffProfile.update({
      where: { id: profile.id },
      data: { deletedAt: new Date(), deletedById: actor.id, status: 'LEFT' },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'TEACHER_DELETED',
      entityType: 'StaffProfile',
      entityId: profile.id,
      after: { employeeNo: profile.employeeNo },
    });
  }

  // ── Profile photo (Phase 2 Step 5) ──────────────────────────────────────
  //
  // Mirrors the student photo: a FileObject under uploads/photos/teachers/,
  // linked from StaffProfile.photoFileId. Replacing a photo unlinks the old
  // FileObject (the file itself is kept on record). Reading follows the same
  // scoping as the profile itself (a teacher reads only their own photo).

  async uploadPhoto(
    actor: AuthenticatedUser,
    profileId: string,
    file: Express.Multer.File,
  ): Promise<PublicTeacher> {
    this.assertCanWrite(actor);
    validateImageFile(file, 'Photo');
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `photos/teachers/${randomUUID()}-${safeName}`;
    const filePath = path.join(this.uploadsDir, storageKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, file.buffer);
    try {
      const fileObject = await this.prisma.$transaction(async (tx) => {
        const created = await tx.fileObject.create({
          data: {
            storageKey,
            originalName: file.originalname,
            mimeType: file.mimetype,
            sizeBytes: file.size,
            uploadedById: actor.id,
          },
        });
        await tx.staffProfile.update({ where: { id: profile.id }, data: { photoFileId: created.id } });
        return created;
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'TEACHER_PHOTO_UPLOADED',
        entityType: 'StaffProfile',
        entityId: profile.id,
        before: { hasPhoto: profile.photoFileId !== null },
        after: { hasPhoto: true, fileName: fileObject.originalName, sizeBytes: fileObject.sizeBytes },
      });
      return this.toPublicTeacher(await this.loadProfileWithUser(profile.id));
    } catch (err) {
      await fs.unlink(filePath).catch(() => undefined);
      throw err;
    }
  }

  async getPhoto(actor: AuthenticatedUser, profileId: string): Promise<DownloadableFile> {
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const withPhoto = await this.prisma.staffProfile.findUnique({
      where: { id: profile.id },
      include: { photoFile: true },
    });
    if (!withPhoto?.photoFile) throw new NotFoundException('This teacher has no photo');
    const filePath = path.join(this.uploadsDir, withPhoto.photoFile.storageKey);
    await fs.access(filePath).catch(() => {
      throw new NotFoundException('The stored photo file is missing');
    });
    return {
      filePath,
      fileName: withPhoto.photoFile.originalName,
      mimeType: withPhoto.photoFile.mimeType,
      sizeBytes: withPhoto.photoFile.sizeBytes,
    };
  }

  async deletePhoto(actor: AuthenticatedUser, profileId: string): Promise<PublicTeacher> {
    this.assertCanWrite(actor);
    const profile = await this.assertCanReadTeacher(actor, profileId);
    if (!profile.photoFileId) throw new NotFoundException('This teacher has no photo');
    await this.prisma.staffProfile.update({ where: { id: profile.id }, data: { photoFileId: null } });
    await this.audit.write({
      actorId: actor.id,
      action: 'TEACHER_PHOTO_REMOVED',
      entityType: 'StaffProfile',
      entityId: profile.id,
      before: { hasPhoto: true },
      after: { hasPhoto: false },
    });
    return this.toPublicTeacher(await this.loadProfileWithUser(profile.id));
  }

  // ── Assignments ─────────────────────────────────────────────────────────
  //
  // The architecture's StaffAssignment table is not duplicated: assignments
  // already live on Module 2's ClassSubject.teacherId (subject teacher)
  // and Section.classTeacherId (class teacher). These endpoints write to
  // those fields, so the teacher's class list (used by students,
  // attendance and results scoping) stays in sync with what is shown here.

  async assignTeacher(
    actor: AuthenticatedUser,
    profileId: string,
    dto: TeacherAssignmentDto,
  ): Promise<{ assignments: TeacherAssignmentRow[] }> {
    this.assertCanWrite(actor);
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const hasSubject = Boolean(dto.classId && dto.subjectId);
    const hasSection = Boolean(dto.sectionId);
    if (hasSubject === hasSection) {
      throw new BadRequestException('Provide classId + subjectId, or sectionId');
    }
    if (hasSubject) {
      const row = await this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId: dto.classId!, subjectId: dto.subjectId! } },
      });
      if (!row) throw new NotFoundException('That subject is not assigned to this class');
      await this.prisma.classSubject.update({
        where: { classId_subjectId: { classId: dto.classId!, subjectId: dto.subjectId! } },
        data: { teacherId: profile.userId },
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'TEACHER_ASSIGNED',
        entityType: 'ClassSubject',
        entityId: `${dto.classId}/${dto.subjectId}`,
        after: { staffProfileId: profile.id, teacherId: profile.userId },
      });
    } else {
      const section = await this.prisma.section.findUnique({ where: { id: dto.sectionId } });
      if (!section || section.deletedAt) throw new NotFoundException('Section not found');
      await this.prisma.section.update({
        where: { id: dto.sectionId },
        data: { classTeacherId: profile.userId },
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'TEACHER_ASSIGNED',
        entityType: 'Section',
        entityId: dto.sectionId!,
        after: { staffProfileId: profile.id, classTeacherId: profile.userId },
      });
    }
    return { assignments: await this.listAssignments(profile) };
  }

  async unassignTeacher(
    actor: AuthenticatedUser,
    profileId: string,
    dto: TeacherAssignmentDto,
  ): Promise<{ assignments: TeacherAssignmentRow[] }> {
    this.assertCanWrite(actor);
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const hasSubject = Boolean(dto.classId && dto.subjectId);
    const hasSection = Boolean(dto.sectionId);
    if (hasSubject === hasSection) {
      throw new BadRequestException('Provide classId + subjectId, or sectionId');
    }
    if (hasSubject) {
      const row = await this.prisma.classSubject.findUnique({
        where: { classId_subjectId: { classId: dto.classId!, subjectId: dto.subjectId! } },
      });
      if (!row) throw new NotFoundException('That subject is not assigned to this class');
      if (row.teacherId !== profile.userId) {
        throw new BadRequestException('This teacher is not assigned to that subject');
      }
      await this.prisma.classSubject.update({
        where: { classId_subjectId: { classId: dto.classId!, subjectId: dto.subjectId! } },
        data: { teacherId: null },
      });
    } else {
      const section = await this.prisma.section.findUnique({ where: { id: dto.sectionId } });
      if (!section || section.deletedAt) throw new NotFoundException('Section not found');
      if (section.classTeacherId !== profile.userId) {
        throw new BadRequestException('This teacher is not the class teacher of that section');
      }
      await this.prisma.section.update({
        where: { id: dto.sectionId },
        data: { classTeacherId: null },
      });
    }
    await this.audit.write({
      actorId: actor.id,
      action: 'TEACHER_UNASSIGNED',
      entityType: 'StaffProfile',
      entityId: profile.id,
      after: { classId: dto.classId ?? null, subjectId: dto.subjectId ?? null, sectionId: dto.sectionId ?? null },
    });
    return { assignments: await this.listAssignments(profile) };
  }

  async listAssignments(profile: StaffProfile): Promise<TeacherAssignmentRow[]> {
    const [subjects, sections] = await Promise.all([
      this.prisma.classSubject.findMany({
        where: { teacherId: profile.userId },
        include: {
          class: { select: { id: true, name: true } },
          subject: { select: { id: true, name: true } },
        },
        orderBy: [{ class: { level: 'asc' } }, { subject: { name: 'asc' } }],
      }),
      this.prisma.section.findMany({
        where: { classTeacherId: profile.userId, deletedAt: null },
        include: { class: { select: { id: true, name: true } } },
        orderBy: [{ class: { level: 'asc' } }, { name: 'asc' }],
      }),
    ]);
    const rows: TeacherAssignmentRow[] = subjects.map((s) => ({
      kind: 'SUBJECT',
      classId: s.class.id,
      className: s.class.name,
      sectionId: null,
      sectionName: null,
      subjectId: s.subject.id,
      subjectName: s.subject.name,
    }));
    for (const section of sections) {
      rows.push({
        kind: 'CLASS_TEACHER',
        classId: section.class.id,
        className: section.class.name,
        sectionId: section.id,
        sectionName: section.name,
        subjectId: null,
        subjectName: null,
      });
    }
    return rows;
  }

  // ── Salary structures ───────────────────────────────────────────────────
  //
  // Versioned: a new structure closes the previous one (effectiveTo = the
  // day before the new effectiveFrom). History is never edited. A
  // structure whose effectiveFrom is on or before an existing structure's
  // effectiveFrom is refused — pay rises go forward in time.

  async createSalaryStructure(
    actor: AuthenticatedUser,
    profileId: string,
    dto: CreateSalaryStructureDto,
  ): Promise<PublicSalaryStructure> {
    if (!['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'].includes(actor.role)) {
      throw new ForbiddenException('Only staff can manage salary structures');
    }
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const effectiveFrom = parseDateString(dto.effectiveFrom);
    for (const component of dto.components ?? []) {
      const hasAmount = component.amountMinor !== undefined && component.amountMinor !== null;
      const hasPercent = component.percentOfBase !== undefined && component.percentOfBase !== null;
      if (hasAmount === hasPercent) {
        throw new BadRequestException(
          `Component "${component.name}" needs exactly one of amountMinor or percentOfBase`,
        );
      }
    }
    const latest = await this.prisma.salaryStructure.findFirst({
      where: { staffProfileId: profile.id },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (latest && effectiveFrom <= latest.effectiveFrom) {
      throw new BadRequestException(
        'A salary structure already exists from that date or later; new structures take effect forward in time',
      );
    }
    const structure = await this.prisma.$transaction(async (tx) => {
      if (latest) {
        await tx.salaryStructure.update({
          where: { id: latest.id },
          data: { effectiveTo: addDays(effectiveFrom, -1) },
        });
      }
      return tx.salaryStructure.create({
        data: {
          staffProfileId: profile.id,
          baseMinor: dto.baseMinor,
          effectiveFrom,
          components: {
            create: (dto.components ?? []).map((c, i) => ({
              name: c.name.trim(),
              type: c.type,
              amountMinor: c.amountMinor ?? null,
              percentOfBase: c.percentOfBase ?? null,
              sortOrder: c.sortOrder ?? i,
              createdById: actor.id,
            })),
          },
          createdById: actor.id,
        },
        include: { components: { orderBy: { sortOrder: 'asc' } } },
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SALARY_STRUCTURE_CREATED',
      entityType: 'SalaryStructure',
      entityId: structure.id,
      after: { staffProfileId: profile.id, baseMinor: dto.baseMinor, effectiveFrom: dto.effectiveFrom },
    });
    return this.toPublicStructure(structure);
  }

  async listSalaryStructures(
    actor: AuthenticatedUser,
    profileId: string,
  ): Promise<PublicSalaryStructure[]> {
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const rows = await this.prisma.salaryStructure.findMany({
      where: { staffProfileId: profile.id },
      include: { components: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { effectiveFrom: 'desc' },
    });
    return rows.map((r) => this.toPublicStructure(r));
  }

  /** The structure in force on a date (latest effectiveFrom <= date, not yet closed). */
  async currentSalaryStructure(
    staffProfileId: string,
    asOf: Date,
  ): Promise<(SalaryStructure & { components: SalaryComponent[] }) | null> {
    return this.prisma.salaryStructure.findFirst({
      where: {
        staffProfileId,
        effectiveFrom: { lte: asOf },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
      },
      include: { components: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  // ── Advances ────────────────────────────────────────────────────────────

  async createAdvance(
    actor: AuthenticatedUser,
    profileId: string,
    dto: CreateAdvanceDto,
  ): Promise<PublicAdvance> {
    if (!['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'].includes(actor.role)) {
      throw new ForbiddenException('Only staff can manage advances');
    }
    const profile = await this.assertCanReadTeacher(actor, profileId);
    if (dto.recoveryPerMonthMinor > dto.amountMinor) {
      throw new BadRequestException('Monthly recovery cannot exceed the advance amount');
    }
    // Default limit (documented in docs/module-6-teachers.md): an advance
    // may not exceed the teacher's current base salary.
    const structure = await this.currentSalaryStructure(profile.id, new Date());
    if (!structure) {
      throw new BadRequestException('The teacher has no salary structure yet');
    }
    if (dto.amountMinor > structure.baseMinor) {
      throw new BadRequestException(
        `An advance may not exceed the teacher's current base salary (${structure.baseMinor} minor units)`,
      );
    }
    const advance = await this.prisma.salaryAdvance.create({
      data: {
        staffProfileId: profile.id,
        amountMinor: dto.amountMinor,
        recoveryPerMonthMinor: dto.recoveryPerMonthMinor,
        balanceMinor: dto.amountMinor,
        createdById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SALARY_ADVANCE_CREATED',
      entityType: 'SalaryAdvance',
      entityId: advance.id,
      after: { staffProfileId: profile.id, amountMinor: dto.amountMinor, recoveryPerMonthMinor: dto.recoveryPerMonthMinor },
    });
    return this.toPublicAdvance(advance);
  }

  async listAdvances(actor: AuthenticatedUser, profileId: string): Promise<PublicAdvance[]> {
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const rows = await this.prisma.salaryAdvance.findMany({
      where: { staffProfileId: profile.id },
      orderBy: { requestedAt: 'desc' },
    });
    return rows.map((r) => this.toPublicAdvance(r));
  }

  async cancelAdvance(
    actor: AuthenticatedUser,
    profileId: string,
    advanceId: string,
    reason?: string,
  ): Promise<PublicAdvance> {
    if (!['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'].includes(actor.role)) {
      throw new ForbiddenException('Only staff can manage advances');
    }
    const profile = await this.assertCanReadTeacher(actor, profileId);
    const advance = await this.prisma.salaryAdvance.findFirst({
      where: { id: advanceId, staffProfileId: profile.id },
    });
    if (!advance) throw new NotFoundException('Advance not found');
    if (advance.status !== 'ACTIVE') {
      throw new BadRequestException(`Only an active advance can be cancelled (status is ${advance.status})`);
    }
    // Cancelling writes off the remaining balance; what was already
    // recovered through payroll stays recovered.
    const updated = await this.prisma.salaryAdvance.update({
      where: { id: advance.id },
      data: { status: 'CANCELLED', balanceMinor: 0, cancelledAt: new Date(), cancelReason: reason ?? null },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'SALARY_ADVANCE_CANCELLED',
      entityType: 'SalaryAdvance',
      entityId: advance.id,
      before: { balanceMinor: advance.balanceMinor, status: advance.status },
      after: { balanceMinor: 0, status: 'CANCELLED' },
      reason: reason ?? null,
    });
    return this.toPublicAdvance(updated);
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  /** Next sequential employee number under an advisory lock (EMP-NNNN). */
  private async nextEmployeeNo(tx: Prisma.TransactionClient): Promise<string> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(202607)`;
    const rows = await tx.staffProfile.findMany({
      where: { employeeNo: { startsWith: 'EMP-' } },
      select: { employeeNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const n = Number.parseInt(row.employeeNo.slice(4), 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
    return `EMP-${String(max + 1).padStart(4, '0')}`;
  }

  private async loadProfileWithUser(profileId: string): Promise<ProfileWithUser> {
    return this.prisma.staffProfile.findUniqueOrThrow({
      where: { id: profileId },
      include: { user: { select: { firstName: true, lastName: true, email: true, phone: true } } },
    });
  }

  private async toPublicTeacher(row: ProfileWithUser): Promise<PublicTeacher> {
    const assignments = await this.listAssignments(row);
    const classNames = [...new Set(assignments.map((a) => a.className))];
    const subjectNames = [
      ...new Set(assignments.filter((a) => a.subjectName).map((a) => a.subjectName!)),
    ];
    return {
      id: row.id,
      userId: row.userId,
      employeeNo: row.employeeNo,
      firstName: row.user.firstName,
      lastName: row.user.lastName,
      email: row.user.email,
      phone: row.user.phone,
      designation: row.designation,
      dateOfJoining: toDateString(row.dateOfJoining),
      status: row.status,
      hasPhoto: row.photoFileId !== null,
      classNames,
      subjectNames,
    };
  }

  /** This month's attendance summary for a teacher (Module 3 semantics). */
  private async attendanceSummaryThisMonth(profileId: string): Promise<AttendanceSummary | null> {
    const settings = await this.settings.getFull();
    const today = todayInTimezone(settings.timezone);
    const from = `${today.slice(0, 7)}-01`;
    const year = await this.students.currentAcademicYear();
    const working = await this.workingDayDates(year.id, from, today);
    const workingDays = [...working.values()].filter(Boolean).length;
    const records = await this.prisma.staffAttendance.findMany({
      where: { staffProfileId: profileId, date: { gte: parseDateString(from), lte: parseDateString(today) } },
    });
    const counts = { present: 0, absent: 0, late: 0, leave: 0 };
    let presentOnWorking = 0;
    let lateOnWorking = 0;
    const markedWorkingDays = new Set<string>();
    for (const record of records) {
      counts[record.status.toLowerCase() as 'present' | 'absent' | 'late' | 'leave'] += 1;
      const ds = toDateString(record.date);
      if (working.get(ds)) {
        markedWorkingDays.add(ds);
        if (record.status === 'PRESENT') presentOnWorking += 1;
        if (record.status === 'LATE') lateOnWorking += 1;
      }
    }
    return {
      ...counts,
      unmarked: Math.max(0, workingDays - markedWorkingDays.size),
      total: records.length,
      workingDays,
      percentage: attendancePercentage(presentOnWorking, lateOnWorking, workingDays),
    };
  }

  /**
   * Working-day flag per date in a range — same rule as Module 3: a
   * SchoolDay row wins, dates without a row fall back to Mon–Fri.
   */
  private async workingDayDates(
    academicYearId: string,
    from: string,
    to: string,
  ): Promise<Map<string, boolean>> {
    const fromDate = parseDateString(from);
    const toDate = parseDateString(to);
    const rows = await this.prisma.schoolDay.findMany({
      where: { academicYearId, date: { gte: fromDate, lte: toDate } },
    });
    const byDate = new Map(rows.map((r) => [toDateString(r.date), r.isWorkingDay]));
    const out = new Map<string, boolean>();
    for (let d = fromDate; d <= toDate; d = addDays(d, 1)) {
      const ds = toDateString(d);
      out.set(ds, byDate.has(ds) ? byDate.get(ds)! : isWeekdayWorking(d));
    }
    return out;
  }

  toPublicLeave(
    row: {
      id: string;
      staffProfileId: string;
      type: 'SICK' | 'CASUAL' | 'ANNUAL' | 'UNPAID';
      fromDate: Date;
      toDate: Date;
      reason: string;
      status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
      decidedByName?: string | null;
      decidedAt: Date | null;
      decisionNote: string | null;
      createdAt: Date;
      staffProfile: { employeeNo: string; user: { firstName: string; lastName: string } };
      decidedBy?: { firstName: string; lastName: string } | null;
    },
    /** Working days in the range (computed by the caller, which owns the calendar). */
    workingDays = 0,
  ) {
    return {
      id: row.id,
      staffProfileId: row.staffProfileId,
      employeeNo: row.staffProfile.employeeNo,
      firstName: row.staffProfile.user.firstName,
      lastName: row.staffProfile.user.lastName,
      type: row.type,
      fromDate: toDateString(row.fromDate),
      toDate: toDateString(row.toDate),
      workingDays,
      reason: row.reason,
      status: row.status,
      decidedByName: row.decidedBy
        ? `${row.decidedBy.firstName} ${row.decidedBy.lastName}`
        : row.decidedByName ?? null,
      decidedAt: row.decidedAt ? row.decidedAt.toISOString() : null,
      decisionNote: row.decisionNote,
      createdAt: row.createdAt.toISOString(),
    };
  }

  toPublicStructure(
    row: SalaryStructure & { components: SalaryComponent[] },
  ): PublicSalaryStructure {
    return {
      id: row.id,
      staffProfileId: row.staffProfileId,
      baseMinor: row.baseMinor,
      effectiveFrom: toDateString(row.effectiveFrom),
      effectiveTo: row.effectiveTo ? toDateString(row.effectiveTo) : null,
      components: row.components.map((c): PublicSalaryComponent => ({
        id: c.id,
        name: c.name,
        type: c.type,
        amountMinor: c.amountMinor,
        percentOfBase: c.percentOfBase,
        sortOrder: c.sortOrder,
      })),
      createdAt: row.createdAt.toISOString(),
    };
  }

  toPublicAdvance(row: {
    id: string;
    staffProfileId: string;
    amountMinor: number;
    recoveryPerMonthMinor: number;
    balanceMinor: number;
    status: 'ACTIVE' | 'RECOVERED' | 'CANCELLED';
    requestedAt: Date;
    recoveredAt: Date | null;
    cancelledAt: Date | null;
    cancelReason: string | null;
  }): PublicAdvance {
    return {
      id: row.id,
      staffProfileId: row.staffProfileId,
      amountMinor: row.amountMinor,
      recoveryPerMonthMinor: row.recoveryPerMonthMinor,
      balanceMinor: row.balanceMinor,
      status: row.status,
      requestedAt: row.requestedAt.toISOString(),
      recoveredAt: row.recoveredAt ? row.recoveredAt.toISOString() : null,
      cancelledAt: row.cancelledAt ? row.cancelledAt.toISOString() : null,
      cancelReason: row.cancelReason,
    };
  }

  toPublicPayslip(row: {
    id: string;
    runId: string;
    staffProfileId: string;
    slipNo: string;
    grossMinor: number;
    deductionsMinor: number;
    advanceRecoveredMinor: number;
    netMinor: number;
    breakdown: unknown;
    advanceBreakdown: unknown;
    status: 'UNPAID' | 'PARTIAL' | 'PAID';
    paidAt: Date | null;
    createdAt: Date;
    run: { month: number; year: number; status: 'DRAFT' | 'APPROVED' | 'PAID' };
    staffProfile: { employeeNo: string; user: { firstName: string; lastName: string }; designation: string };
    payments: { amountMinor: number }[];
  }): import('@sms/shared').PublicPayslip {
    const paidMinor = row.payments.reduce((sum, p) => sum + p.amountMinor, 0);
    // The breakdown was frozen at generation time, so the slip never
    // changes when the salary structure changes later.
    const breakdown = (row.breakdown ?? {}) as {
      baseMinor?: number;
      allowances?: import('@sms/shared').PayslipComponentRow[];
      deductions?: import('@sms/shared').PayslipComponentRow[];
    };
    return {
      id: row.id,
      runId: row.runId,
      staffProfileId: row.staffProfileId,
      employeeNo: row.staffProfile.employeeNo,
      firstName: row.staffProfile.user.firstName,
      lastName: row.staffProfile.user.lastName,
      designation: row.staffProfile.designation,
      slipNo: row.slipNo,
      month: row.run.month,
      year: row.run.year,
      runStatus: row.run.status,
      grossMinor: row.grossMinor,
      deductionsMinor: row.deductionsMinor,
      advanceRecoveredMinor: row.advanceRecoveredMinor,
      netMinor: row.netMinor,
      paidMinor,
      outstandingMinor: row.netMinor - paidMinor,
      status: row.status,
      paidAt: row.paidAt ? row.paidAt.toISOString() : null,
      baseMinor: breakdown.baseMinor ?? 0,
      allowances: breakdown.allowances ?? [],
      deductions: breakdown.deductions ?? [],
      advanceBreakdown: (row.advanceBreakdown as { advanceId: string; recoveredMinor: number }[]) ?? [],
      createdAt: row.createdAt.toISOString(),
    };
  }
}
