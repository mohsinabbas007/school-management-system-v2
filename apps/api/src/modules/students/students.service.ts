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
import type { AcademicYear, Class, Prisma, Role, Section, Student } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RefreshTokenService } from '../auth/refresh-token.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type { DownloadableFile } from './documents.service';
import type {
  CreateEnrollmentDto,
  CreateGuardianDto,
  CreateStudentDto,
  GuardianInputDto,
  StudentQueryDto,
  UpdateEnrollmentDto,
  UpdateGuardianDto,
  UpdateStudentDto,
} from './dto/students.dto';
import type {
  PublicEnrollment,
  PublicGuardian,
  PublicStudent,
  PublicStudentDocument,
} from '@sms/shared';

/** Student detail: profile + guardians + enrolment history + documents. */
export interface StudentDetail extends PublicStudent {
  guardians: PublicGuardian[];
  enrollments: PublicEnrollment[];
  documents: PublicStudentDocument[];
}

export interface GuardianLoginResult {
  guardianId: string;
  email: string;
  /** One-time temporary password, only when a new login was just created. */
  temporaryPassword?: string;
  /** True when the guardian was linked to an existing PARENT login instead of creating one. */
  loginReused?: boolean;
}

export interface CreateStudentResult extends StudentDetail {
  /** Temporary passwords for guardians whose login was just created. Shown once, never stored. */
  guardianLogins: GuardianLoginResult[];
  /** True when the chosen section was already at (or over) capacity. Capacity is a soft warning, not a block. */
  capacityWarning: boolean;
}

type StudentWithEnrollment = Prisma.StudentGetPayload<{
  include: {
    enrollments: {
      include: { class: true; section: true; academicYear: true };
    };
  };
}>;

type StudentDetailRow = Prisma.StudentGetPayload<{
  include: {
    enrollments: { include: { class: true; section: true; academicYear: true } };
    guardians: { include: { guardian: true } };
    documents: { include: { file: true; verifiedBy: true } };
  };
}>;

type EnrollmentRow = Prisma.EnrollmentGetPayload<{
  include: { class: true; section: true; academicYear: true };
}>;

type GuardianLinkRow = Prisma.StudentGuardianGetPayload<{
  include: { guardian: true };
}>;

type DocumentRow = Prisma.StudentDocumentGetPayload<{
  include: { file: true; verifiedBy: true };
}>;

function toPublicEnrollment(e: EnrollmentRow): PublicEnrollment {
  return {
    id: e.id,
    academicYearId: e.academicYearId,
    academicYearName: e.academicYear.name,
    classId: e.classId,
    className: e.class.name,
    sectionId: e.sectionId,
    sectionName: e.section.name,
    rollNo: e.rollNo,
    status: e.status,
  };
}

function toPublicGuardian(link: GuardianLinkRow): PublicGuardian {
  const g = link.guardian;
  return {
    id: g.id,
    name: g.name,
    relationship: g.relationship,
    phone: g.phone,
    email: g.email,
    cnic: g.cnic,
    whatsapp: g.whatsapp,
    occupation: g.occupation,
    address: g.address,
    isPrimary: link.isPrimary,
    canPickup: link.canPickup,
    hasLogin: g.userId !== null,
  };
}

export function toPublicDocument(d: DocumentRow): PublicStudentDocument {
  return {
    id: d.id,
    type: d.type,
    originalName: d.file?.originalName ?? null,
    mimeType: d.file?.mimeType ?? null,
    sizeBytes: d.file?.sizeBytes ?? null,
    hasFile: d.fileId !== null,
    verifiedAt: d.verifiedAt?.toISOString() ?? null,
    verifiedByName: d.verifiedBy ? `${d.verifiedBy.firstName} ${d.verifiedBy.lastName}` : null,
    createdAt: d.createdAt.toISOString(),
  };
}

function toPublicStudent(row: StudentWithEnrollment): PublicStudent {
  const current = row.enrollments[0] ?? null;
  return {
    id: row.id,
    admissionNo: row.admissionNo,
    firstName: row.firstName,
    lastName: row.lastName,
    dateOfBirth: row.dateOfBirth.toISOString().slice(0, 10),
    gender: row.gender,
    bloodGroup: row.bloodGroup,
    email: row.email,
    phone: row.phone,
    address: row.address,
    religion: row.religion,
    placeOfBirth: row.placeOfBirth,
    previousSchool: row.previousSchool,
    transportRoute: row.transportRoute,
    remarks: row.remarks,
    admissionDate: row.admissionDate.toISOString().slice(0, 10),
    status: row.status,
    hasPhoto: row.photoFileId !== null,
    currentEnrollment: current ? toPublicEnrollment(current) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toStudentDetail(row: StudentDetailRow, includeDocuments: boolean): StudentDetail {
  const sortedEnrollments = [...row.enrollments].sort(
    (a, b) => b.academicYear.startDate.getTime() - a.academicYear.startDate.getTime(),
  );
  const base = toPublicStudent(row);
  // currentEnrollment is the latest year's enrolment.
  base.currentEnrollment = sortedEnrollments[0] ? toPublicEnrollment(sortedEnrollments[0]) : null;
  return {
    ...base,
    guardians: [...row.guardians]
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary))
      .map(toPublicGuardian),
    enrollments: sortedEnrollments.map(toPublicEnrollment),
    documents: includeDocuments ? row.documents.map(toPublicDocument) : [],
  };
}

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

const STUDENT_WRITERS: Role[] = ['SUPER_ADMIN', 'ADMIN'];

/**
 * Students (architecture §7, §11): admission, profiles, guardians,
 * enrolments, documents and bulk import.
 *
 * Ownership scoping is enforced here, in the service layer — never only in
 * the UI. A Student sees only their own record; a Parent only linked
 * children; a Teacher only students in their own classes; an Accountant is
 * read-only. Out-of-scope students return 404, not 403, so one family's
 * existence is never leaked to another.
 */
@Injectable()
export class StudentsService {
  private readonly uploadsDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refreshTokens: RefreshTokenService,
    config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

  // ── Scoping helpers ─────────────────────────────────────────────────────

  /** Classes a teacher teaches: class-teacher sections + assigned subjects. */
  async teacherClassIds(teacherUserId: string): Promise<string[]> {
    const [sections, subjects] = await Promise.all([
      this.prisma.section.findMany({
        where: { classTeacherId: teacherUserId, deletedAt: null },
        select: { classId: true },
      }),
      this.prisma.classSubject.findMany({ where: { teacherId: teacherUserId }, select: { classId: true } }),
    ]);
    return [...new Set([...sections.map((s) => s.classId), ...subjects.map((s) => s.classId)])];
  }

  /** Student ids the caller may see, or null for unrestricted staff. */
  private async ownStudentIds(actor: AuthenticatedUser): Promise<string[] | null> {
    if (actor.role === 'STUDENT') {
      const row = await this.prisma.student.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      return row ? [row.id] : [];
    }
    if (actor.role === 'PARENT') {
      const guardian = await this.prisma.guardian.findFirst({
        where: { userId: actor.id, deletedAt: null },
        select: { id: true },
      });
      if (!guardian) return [];
      const links = await this.prisma.studentGuardian.findMany({
        where: { guardianId: guardian.id },
        select: { studentId: true },
      });
      return links.map((l) => l.studentId);
    }
    return null;
  }

  async currentAcademicYear(): Promise<AcademicYear> {
    const year = await this.prisma.academicYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('No current academic year is configured');
    return year;
  }

  /** Extra where-clause for list queries, from the caller's role. */
  private async scopeWhere(
    actor: AuthenticatedUser,
    academicYearId: string,
  ): Promise<Prisma.StudentWhereInput> {
    if (actor.role === 'TEACHER') {
      const classIds = await this.teacherClassIds(actor.id);
      // An empty `in` list matches nothing (Prisma renders it as false),
      // which is what a teacher with no classes should see.
      return { enrollments: { some: { classId: { in: classIds }, academicYearId } } };
    }
    const own = await this.ownStudentIds(actor);
    if (own !== null) {
      return { id: { in: own } };
    }
    return {};
  }

  /** Load a student the caller is allowed to read, or 404. */
  async assertCanReadStudent(actor: AuthenticatedUser, id: string, academicYearId?: string): Promise<Student> {
    const student = await this.prisma.student.findFirst({ where: { id, deletedAt: null } });
    if (!student) throw new NotFoundException('Student not found');
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ADMIN' || actor.role === 'ACCOUNTANT') return student;
    if (actor.role === 'STUDENT') {
      if (student.userId === actor.id) return student;
      throw new NotFoundException('Student not found');
    }
    if (actor.role === 'PARENT') {
      const own = await this.ownStudentIds(actor);
      if (own?.includes(id)) return student;
      throw new NotFoundException('Student not found');
    }
    // TEACHER: the student must be enrolled in one of their classes.
    const year = academicYearId
      ? await this.prisma.academicYear.findUnique({ where: { id: academicYearId } })
      : await this.currentAcademicYear();
    if (!year) throw new NotFoundException('Student not found');
    const classIds = await this.teacherClassIds(actor.id);
    if (classIds.length === 0) throw new NotFoundException('Student not found');
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { studentId: id, academicYearId: year.id, classId: { in: classIds } },
      select: { id: true },
    });
    if (!enrollment) throw new NotFoundException('Student not found');
    return student;
  }

  private assertCanWrite(actor: AuthenticatedUser): void {
    if (!STUDENT_WRITERS.includes(actor.role)) {
      throw new ForbiddenException('Only Super Admin and Admin manage students');
    }
  }

  // ── Admission numbers ───────────────────────────────────────────────────

  /**
   * Next sequential admission number for a year: ADM-<startYear>-NNNN.
   * Runs inside a transaction under a per-year advisory lock, so two
   * concurrent admissions can never receive the same number.
   */
  private async nextAdmissionNo(
    tx: Prisma.TransactionClient,
    year: AcademicYear,
  ): Promise<string> {
    const startYear = year.startDate.getFullYear();
    const prefix = `ADM-${startYear}-`;
    // $executeRaw (not $queryRaw): pg_advisory_xact_lock returns void,
    // which $queryRaw cannot deserialize.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(202602, hashtext(${year.id}))`;
    const rows = await tx.student.findMany({
      where: { admissionNo: { startsWith: prefix } },
      select: { admissionNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const n = parseInt(row.admissionNo.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  private async nextRollNo(
    tx: Prisma.TransactionClient,
    academicYearId: string,
    classId: string,
    sectionId: string,
  ): Promise<number> {
    const rows = await tx.enrollment.findMany({
      where: { academicYearId, classId, sectionId, rollNo: { not: null } },
      select: { rollNo: true },
    });
    const max = rows.reduce((m, r) => Math.max(m, r.rollNo ?? 0), 0);
    return max + 1;
  }

  // ── Students: CRUD ──────────────────────────────────────────────────────

  async create(actor: AuthenticatedUser, dto: CreateStudentDto): Promise<CreateStudentResult> {
    this.assertCanWrite(actor);
    const year = dto.enrollment.academicYearId
      ? await this.requireAcademicYear(dto.enrollment.academicYearId)
      : await this.currentAcademicYear();
    const { classRow, sectionRow } = await this.requireClassAndSection(
      year.id,
      dto.enrollment.classId,
      dto.enrollment.sectionId,
    );
    if (dto.admissionNo) {
      const clash = await this.prisma.student.findUnique({ where: { admissionNo: dto.admissionNo } });
      if (clash) throw new ConflictException(`Admission number ${dto.admissionNo} is already in use`);
    }

    // Hash temporary passwords before the transaction (no I/O inside it
    // that can be done up front). An email already used by a non-parent
    // account is a conflict; an existing PARENT account is reused instead
    // of creating a second login for the same person.
    const loginGuardians = (dto.guardians ?? []).filter((g) => g.createLogin);
    for (const g of loginGuardians) {
      if (!g.email) {
        throw new BadRequestException(`Guardian ${g.name} needs an email to create a login`);
      }
      const existingUser = await this.prisma.user.findUnique({ where: { email: g.email } });
      if (existingUser && (existingUser.role !== 'PARENT' || existingUser.deletedAt)) {
        throw new ConflictException(`Email ${g.email} is already used by another account`);
      }
    }
    const loginPasswords = new Map<string, { password: string; hash: string }>();
    for (const g of loginGuardians) {
      const password = generateTemporaryPassword();
      loginPasswords.set(g.email as string, { password, hash: await hash(password, { algorithm: Algorithm.Argon2id }) });
    }

    const admissionDate = dto.admissionDate ? new Date(dto.admissionDate) : new Date();
    const created = await this.prisma.$transaction(async (tx) => {
      const admissionNo = dto.admissionNo ?? (await this.nextAdmissionNo(tx, year));
      const enrolledCount = await tx.enrollment.count({
        where: { academicYearId: year.id, sectionId: sectionRow.id, status: { not: 'LEFT' } },
      });
      const capacityWarning = enrolledCount >= sectionRow.capacity;
      let rollNo = dto.enrollment.rollNo ?? null;
      if (rollNo === null) {
        rollNo = await this.nextRollNo(tx, year.id, classRow.id, sectionRow.id);
      } else {
        const clash = await tx.enrollment.findFirst({
          where: { academicYearId: year.id, classId: classRow.id, sectionId: sectionRow.id, rollNo },
        });
        if (clash) throw new ConflictException(`Roll number ${rollNo} is already taken in this section`);
      }
      const student = await tx.student.create({
        data: {
          admissionNo,
          firstName: dto.firstName,
          lastName: dto.lastName,
          dateOfBirth: new Date(dto.dateOfBirth),
          gender: dto.gender,
          bloodGroup: dto.bloodGroup ?? null,
          email: dto.email ?? null,
          phone: dto.phone ?? null,
          address: dto.address ?? null,
          religion: dto.religion ?? null,
          placeOfBirth: dto.placeOfBirth ?? null,
          previousSchool: dto.previousSchool ?? null,
          transportRoute: dto.transportRoute ?? null,
          remarks: dto.remarks ?? null,
          admissionDate,
          status: 'ACTIVE',
          createdById: actor.id,
        },
      });
      await tx.enrollment.create({
        data: {
          studentId: student.id,
          academicYearId: year.id,
          classId: classRow.id,
          sectionId: sectionRow.id,
          rollNo,
          status: 'ACTIVE',
          createdById: actor.id,
        },
      });
      const guardianLogins: GuardianLoginResult[] = [];
      for (const g of dto.guardians ?? []) {
        const link = await this.linkGuardianTx(tx, actor, student.id, g);
        const login = loginPasswords.get(g.email as string);
        if (g.createLogin && login && link.guardianId) {
          const outcome = await this.createGuardianLoginTx(tx, actor, link.guardianId, g.email as string, login.hash);
          if (outcome === 'created') {
            guardianLogins.push({ guardianId: link.guardianId, email: g.email as string, temporaryPassword: login.password });
          } else if (outcome === 'reused') {
            guardianLogins.push({ guardianId: link.guardianId, email: g.email as string, loginReused: true });
          } else {
            throw new ConflictException(`Email ${g.email} is already used by another account`);
          }
        }
      }
      return { student, capacityWarning, guardianLogins };
    });

    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_CREATED',
      entityType: 'Student',
      entityId: created.student.id,
      after: {
        admissionNo: created.student.admissionNo,
        name: `${dto.firstName} ${dto.lastName}`,
        classId: dto.enrollment.classId,
        sectionId: dto.enrollment.sectionId,
      },
    });
    const detail = await this.loadDetail(created.student.id, true);
    return { ...detail, guardianLogins: created.guardianLogins, capacityWarning: created.capacityWarning };
  }

  async list(
    actor: AuthenticatedUser,
    query: StudentQueryDto,
  ): Promise<{ data: PublicStudent[]; meta: { total: number; page: number; pageSize: number } }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const sortField = query.sort ?? 'lastName';
    const order = query.order ?? 'asc';
    const year = query.academicYearId
      ? await this.requireAcademicYear(query.academicYearId)
      : await this.currentAcademicYear();

    const where: Prisma.StudentWhereInput = { deletedAt: null };
    if (query.search) {
      const term = query.search.trim();
      where.OR = [
        { firstName: { contains: term, mode: 'insensitive' } },
        { lastName: { contains: term, mode: 'insensitive' } },
        { admissionNo: { contains: term, mode: 'insensitive' } },
        { email: { contains: term, mode: 'insensitive' } },
        { phone: { contains: term, mode: 'insensitive' } },
      ];
    }
    if (query.status) where.status = query.status;
    if (query.gender) where.gender = query.gender;
    if (query.classId || query.sectionId) {
      where.enrollments = {
        some: {
          academicYearId: year.id,
          ...(query.classId ? { classId: query.classId } : {}),
          ...(query.sectionId ? { sectionId: query.sectionId } : {}),
        },
      };
    }
    Object.assign(where, await this.scopeWhere(actor, year.id));

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.student.findMany({
        where,
        include: {
          enrollments: {
            where: { academicYearId: year.id },
            include: { class: true, section: true, academicYear: true },
            take: 1,
          },
        },
        orderBy: { [sortField]: order },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.student.count({ where }),
    ]);
    return { data: rows.map(toPublicStudent), meta: { total, page, pageSize } };
  }

  async findById(actor: AuthenticatedUser, id: string, academicYearId?: string): Promise<StudentDetail> {
    await this.assertCanReadStudent(actor, id, academicYearId);
    // Teachers and Accountants never see documents (permission matrix §11).
    const includeDocuments = actor.role !== 'TEACHER' && actor.role !== 'ACCOUNTANT';
    return this.loadDetail(id, includeDocuments);
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateStudentDto): Promise<PublicStudent> {
    this.assertCanWrite(actor);
    const target = await this.requireStudent(id);
    const data: Prisma.StudentUpdateInput = {};
    if (dto.firstName !== undefined) data.firstName = dto.firstName;
    if (dto.lastName !== undefined) data.lastName = dto.lastName;
    if (dto.dateOfBirth !== undefined) data.dateOfBirth = new Date(dto.dateOfBirth);
    if (dto.gender !== undefined) data.gender = dto.gender;
    if (dto.bloodGroup !== undefined) data.bloodGroup = dto.bloodGroup;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.phone !== undefined) data.phone = dto.phone;
    if (dto.address !== undefined) data.address = dto.address;
    if (dto.religion !== undefined) data.religion = dto.religion;
    if (dto.placeOfBirth !== undefined) data.placeOfBirth = dto.placeOfBirth;
    if (dto.previousSchool !== undefined) data.previousSchool = dto.previousSchool;
    if (dto.transportRoute !== undefined) data.transportRoute = dto.transportRoute;
    if (dto.remarks !== undefined) data.remarks = dto.remarks;
    if (dto.admissionDate !== undefined) data.admissionDate = new Date(dto.admissionDate);
    if (dto.status !== undefined) data.status = dto.status;
    const year = await this.currentAcademicYear();
    const updated = await this.prisma.student.update({
      where: { id },
      data,
      include: {
        enrollments: {
          where: { academicYearId: year.id },
          include: { class: true, section: true, academicYear: true },
          take: 1,
        },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_UPDATED',
      entityType: 'Student',
      entityId: id,
      before: { firstName: target.firstName, lastName: target.lastName, status: target.status },
      after: { firstName: updated.firstName, lastName: updated.lastName, status: updated.status },
    });
    return toPublicStudent(updated);
  }

  // ── Profile photo (Phase 2 Step 5) ──────────────────────────────────────
  //
  // The photo is a FileObject under uploads/photos/students/, linked from
  // Student.photoFileId. Replacing a photo unlinks the old FileObject (the
  // file itself is kept on record, like the school-logo and expense-receipt
  // removals). Reading follows the same scoping as the profile itself.

  async uploadPhoto(
    actor: AuthenticatedUser,
    id: string,
    file: Express.Multer.File,
  ): Promise<PublicStudent> {
    this.assertCanWrite(actor);
    validateImageFile(file, 'Photo');
    const student = await this.requireStudent(id);
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `photos/students/${randomUUID()}-${safeName}`;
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
        await tx.student.update({ where: { id }, data: { photoFileId: created.id } });
        return created;
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'STUDENT_PHOTO_UPLOADED',
        entityType: 'Student',
        entityId: id,
        before: { hasPhoto: student.photoFileId !== null },
        after: { hasPhoto: true, fileName: fileObject.originalName, sizeBytes: fileObject.sizeBytes },
      });
      return toPublicStudent(await this.loadForList(id));
    } catch (err) {
      await fs.unlink(filePath).catch(() => undefined);
      throw err;
    }
  }

  async getPhoto(actor: AuthenticatedUser, id: string): Promise<DownloadableFile> {
    await this.assertCanReadStudent(actor, id);
    const student = await this.prisma.student.findFirst({
      where: { id, deletedAt: null },
      include: { photoFile: true },
    });
    if (!student?.photoFile) throw new NotFoundException('This student has no photo');
    const filePath = path.join(this.uploadsDir, student.photoFile.storageKey);
    await fs.access(filePath).catch(() => {
      throw new NotFoundException('The stored photo file is missing');
    });
    return {
      filePath,
      fileName: student.photoFile.originalName,
      mimeType: student.photoFile.mimeType,
      sizeBytes: student.photoFile.sizeBytes,
    };
  }

  async deletePhoto(actor: AuthenticatedUser, id: string): Promise<PublicStudent> {
    this.assertCanWrite(actor);
    const student = await this.requireStudent(id);
    if (!student.photoFileId) throw new NotFoundException('This student has no photo');
    await this.prisma.student.update({ where: { id }, data: { photoFileId: null } });
    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_PHOTO_REMOVED',
      entityType: 'Student',
      entityId: id,
      before: { hasPhoto: true },
      after: { hasPhoto: false },
    });
    return toPublicStudent(await this.loadForList(id));
  }

  /** Minimal row for re-rendering the public shape after a photo change. */
  private async loadForList(id: string) {
    const year = await this.currentAcademicYear();
    return this.prisma.student.findUniqueOrThrow({
      where: { id },
      include: {
        enrollments: {
          where: { academicYearId: year.id },
          include: { class: true, section: true, academicYear: true },
          take: 1,
        },
      },
    });
  }

  async deactivate(actor: AuthenticatedUser, id: string): Promise<PublicStudent> {
    this.assertCanWrite(actor);
    const target = await this.requireStudent(id);
    const year = await this.currentAcademicYear();
    const updated = await this.prisma.student.update({
      where: { id },
      data: { status: 'LEFT' },
      include: {
        enrollments: {
          where: { academicYearId: year.id },
          include: { class: true, section: true, academicYear: true },
          take: 1,
        },
      },
    });
    if (target.userId) await this.refreshTokens.revokeAllForUser(target.userId);
    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_DEACTIVATED',
      entityType: 'Student',
      entityId: id,
      before: { status: target.status },
      after: { status: 'LEFT' },
    });
    return toPublicStudent(updated);
  }

  async reactivate(actor: AuthenticatedUser, id: string): Promise<PublicStudent> {
    this.assertCanWrite(actor);
    const student = await this.prisma.student.findFirst({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');
    if (student.deletedAt !== null) {
      return this.restore(actor, id);
    }
    const year = await this.currentAcademicYear();
    const updated = await this.prisma.student.update({
      where: { id },
      data: { status: 'ACTIVE' },
      include: {
        enrollments: {
          where: { academicYearId: year.id },
          include: { class: true, section: true, academicYear: true },
          take: 1,
        },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_REACTIVATED',
      entityType: 'Student',
      entityId: id,
      before: { status: student.status },
      after: { status: 'ACTIVE' },
    });
    return toPublicStudent(updated);
  }

  /** Soft delete: the record disappears from lists but history is kept. */
  async softDelete(actor: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanWrite(actor);
    const target = await this.requireStudent(id);
    await this.prisma.student.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: actor.id, status: 'LEFT' },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_DELETED',
      entityType: 'Student',
      entityId: id,
      before: { admissionNo: target.admissionNo, status: target.status },
      after: { deleted: true },
    });
  }

  async restore(actor: AuthenticatedUser, id: string): Promise<PublicStudent> {
    this.assertCanWrite(actor);
    const student = await this.prisma.student.findFirst({ where: { id } });
    if (!student) throw new NotFoundException('Student not found');
    if (student.deletedAt === null) throw new BadRequestException('Student is not deleted');
    const year = await this.currentAcademicYear();
    const updated = await this.prisma.student.update({
      where: { id },
      data: { deletedAt: null, deletedById: null, status: 'ACTIVE' },
      include: {
        enrollments: {
          where: { academicYearId: year.id },
          include: { class: true, section: true, academicYear: true },
          take: 1,
        },
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_RESTORED',
      entityType: 'Student',
      entityId: id,
      after: { status: 'ACTIVE' },
    });
    return toPublicStudent(updated);
  }

  // ── Enrolments ──────────────────────────────────────────────────────────

  async addEnrollment(actor: AuthenticatedUser, studentId: string, dto: CreateEnrollmentDto): Promise<PublicEnrollment> {
    this.assertCanWrite(actor);
    await this.requireStudent(studentId);
    const year = dto.academicYearId
      ? await this.requireAcademicYear(dto.academicYearId)
      : await this.currentAcademicYear();
    const { classRow, sectionRow } = await this.requireClassAndSection(year.id, dto.classId, dto.sectionId);
    const existing = await this.prisma.enrollment.findUnique({
      where: { studentId_academicYearId: { studentId, academicYearId: year.id } },
    });
    if (existing) {
      throw new ConflictException(`Student is already enrolled in ${year.name}`);
    }
    const created = await this.prisma.$transaction(async (tx) => {
      let rollNo = dto.rollNo ?? null;
      if (rollNo === null) {
        rollNo = await this.nextRollNo(tx, year.id, classRow.id, sectionRow.id);
      } else {
        const clash = await tx.enrollment.findFirst({
          where: { academicYearId: year.id, classId: classRow.id, sectionId: sectionRow.id, rollNo },
        });
        if (clash) throw new ConflictException(`Roll number ${rollNo} is already taken in this section`);
      }
      return tx.enrollment.create({
        data: {
          studentId,
          academicYearId: year.id,
          classId: classRow.id,
          sectionId: sectionRow.id,
          rollNo,
          status: 'ACTIVE',
          createdById: actor.id,
        },
        include: { class: true, section: true, academicYear: true },
      });
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ENROLLMENT_CREATED',
      entityType: 'Enrollment',
      entityId: created.id,
      after: { studentId, academicYearId: year.id, classId: classRow.id, sectionId: sectionRow.id, rollNo: created.rollNo },
    });
    return toPublicEnrollment(created);
  }

  async updateEnrollment(
    actor: AuthenticatedUser,
    studentId: string,
    enrollmentId: string,
    dto: UpdateEnrollmentDto,
  ): Promise<PublicEnrollment> {
    this.assertCanWrite(actor);
    await this.requireStudent(studentId);
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { id: enrollmentId, studentId },
      include: { class: true, section: true, academicYear: true },
    });
    if (!enrollment) throw new NotFoundException('Enrolment not found');
    const classId = dto.classId ?? enrollment.classId;
    const sectionId = dto.sectionId ?? enrollment.sectionId;
    if (dto.classId !== undefined || dto.sectionId !== undefined) {
      await this.requireClassAndSection(enrollment.academicYearId, classId, sectionId);
    }
    if (dto.rollNo !== undefined && dto.rollNo !== enrollment.rollNo) {
      const clash = await this.prisma.enrollment.findFirst({
        where: {
          academicYearId: enrollment.academicYearId,
          classId,
          sectionId,
          rollNo: dto.rollNo,
          id: { not: enrollmentId },
        },
      });
      if (clash) throw new ConflictException(`Roll number ${dto.rollNo} is already taken in this section`);
    }
    const data: Prisma.EnrollmentUpdateInput = {};
    if (dto.classId !== undefined) data.class = { connect: { id: dto.classId } };
    if (dto.sectionId !== undefined) data.section = { connect: { id: dto.sectionId } };
    if (dto.rollNo !== undefined) data.rollNo = dto.rollNo;
    if (dto.status !== undefined) data.status = dto.status;
    const updated = await this.prisma.enrollment.update({
      where: { id: enrollmentId },
      data,
      include: { class: true, section: true, academicYear: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'ENROLLMENT_UPDATED',
      entityType: 'Enrollment',
      entityId: enrollmentId,
      before: { classId: enrollment.classId, sectionId: enrollment.sectionId, rollNo: enrollment.rollNo, status: enrollment.status },
      after: { classId: updated.classId, sectionId: updated.sectionId, rollNo: updated.rollNo, status: updated.status },
    });
    return toPublicEnrollment(updated);
  }

  // ── Guardians ───────────────────────────────────────────────────────────

  async listGuardians(actor: AuthenticatedUser, studentId: string): Promise<PublicGuardian[]> {
    await this.assertCanReadStudent(actor, studentId);
    const links = await this.prisma.studentGuardian.findMany({
      where: { studentId },
      include: { guardian: true },
      orderBy: [{ isPrimary: 'desc' }, { guardian: { name: 'asc' } }],
    });
    return links.filter((l) => l.guardian.deletedAt === null).map(toPublicGuardian);
  }

  async addGuardian(
    actor: AuthenticatedUser,
    studentId: string,
    dto: CreateGuardianDto,
  ): Promise<{ guardian: PublicGuardian; temporaryPassword?: string }> {
    this.assertCanWrite(actor);
    await this.requireStudent(studentId);
    let temporaryPassword: string | undefined;
    let passwordHash: string | undefined;
    if (dto.createLogin) {
      if (!dto.email) throw new BadRequestException('A guardian login needs an email address');
      const existingUser = await this.prisma.user.findUnique({ where: { email: dto.email } });
      if (existingUser && (existingUser.role !== 'PARENT' || existingUser.deletedAt)) {
        throw new ConflictException(`Email ${dto.email} is already used by another account`);
      }
      temporaryPassword = generateTemporaryPassword();
      passwordHash = await hash(temporaryPassword, { algorithm: Algorithm.Argon2id });
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const link = await this.linkGuardianTx(tx, actor, studentId, dto);
      if (dto.createLogin && passwordHash && dto.email) {
        const outcome = await this.createGuardianLoginTx(tx, actor, link.guardianId, dto.email, passwordHash);
        if (outcome === 'reused') temporaryPassword = undefined;
        if (outcome === 'taken') throw new ConflictException(`Email ${dto.email} is already used by another account`);
      }
      return link;
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'GUARDIAN_LINKED',
      entityType: 'StudentGuardian',
      entityId: studentId,
      after: { studentId, guardianId: result.guardianId, relationship: dto.relationship },
    });
    const link = await this.prisma.studentGuardian.findUniqueOrThrow({
      where: { studentId_guardianId: { studentId, guardianId: result.guardianId } },
      include: { guardian: true },
    });
    return { guardian: toPublicGuardian(link), temporaryPassword };
  }

  async updateGuardian(
    actor: AuthenticatedUser,
    studentId: string,
    guardianId: string,
    dto: UpdateGuardianDto,
  ): Promise<PublicGuardian> {
    this.assertCanWrite(actor);
    await this.requireStudent(studentId);
    const link = await this.prisma.studentGuardian.findUnique({
      where: { studentId_guardianId: { studentId, guardianId } },
      include: { guardian: true },
    });
    if (!link || link.guardian.deletedAt !== null) throw new NotFoundException('Guardian not found for this student');
    if (dto.isPrimary === true) {
      await this.prisma.studentGuardian.updateMany({
        where: { studentId, guardianId: { not: guardianId } },
        data: { isPrimary: false },
      });
    }
    const data: Prisma.GuardianUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.relationship !== undefined) data.relationship = dto.relationship;
    if (dto.phone !== undefined) data.phone = dto.phone;
    if (dto.email !== undefined) data.email = dto.email;
    if (dto.cnic !== undefined) data.cnic = dto.cnic;
    if (dto.whatsapp !== undefined) data.whatsapp = dto.whatsapp;
    if (dto.occupation !== undefined) data.occupation = dto.occupation;
    if (dto.address !== undefined) data.address = dto.address;
    await this.prisma.guardian.update({ where: { id: guardianId }, data });
    if (dto.isPrimary !== undefined || dto.canPickup !== undefined) {
      await this.prisma.studentGuardian.update({
        where: { studentId_guardianId: { studentId, guardianId } },
        data: {
          ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
          ...(dto.canPickup !== undefined ? { canPickup: dto.canPickup } : {}),
        },
      });
    }
    await this.audit.write({
      actorId: actor.id,
      action: 'GUARDIAN_UPDATED',
      entityType: 'Guardian',
      entityId: guardianId,
      before: { name: link.guardian.name, relationship: link.guardian.relationship },
      after: { name: dto.name ?? link.guardian.name, relationship: dto.relationship ?? link.guardian.relationship },
    });
    const updated = await this.prisma.studentGuardian.findUniqueOrThrow({
      where: { studentId_guardianId: { studentId, guardianId } },
      include: { guardian: true },
    });
    return toPublicGuardian(updated);
  }

  async unlinkGuardian(actor: AuthenticatedUser, studentId: string, guardianId: string): Promise<void> {
    this.assertCanWrite(actor);
    await this.requireStudent(studentId);
    const link = await this.prisma.studentGuardian.findUnique({
      where: { studentId_guardianId: { studentId, guardianId } },
    });
    if (!link) throw new NotFoundException('Guardian not found for this student');
    await this.prisma.studentGuardian.delete({
      where: { studentId_guardianId: { studentId, guardianId } },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'GUARDIAN_UNLINKED',
      entityType: 'StudentGuardian',
      entityId: studentId,
      after: { studentId, guardianId },
    });
  }

  /** Create a PARENT login for an existing guardian. Returns the one-time temporary password. */
  async createGuardianLogin(actor: AuthenticatedUser, studentId: string, guardianId: string): Promise<GuardianLoginResult> {
    this.assertCanWrite(actor);
    await this.requireStudent(studentId);
    const link = await this.prisma.studentGuardian.findUnique({
      where: { studentId_guardianId: { studentId, guardianId } },
    });
    if (!link) throw new NotFoundException('Guardian not found for this student');
    const guardian = await this.prisma.guardian.findFirst({ where: { id: guardianId, deletedAt: null } });
    if (!guardian) throw new NotFoundException('Guardian not found');
    if (guardian.userId) throw new ConflictException('This guardian already has a login');
    if (!guardian.email) throw new BadRequestException('The guardian needs an email address before a login can be created');
    const existingUser = await this.prisma.user.findUnique({ where: { email: guardian.email } });
    if (existingUser) {
      if (existingUser.role === 'PARENT' && !existingUser.deletedAt) {
        await this.prisma.guardian.update({ where: { id: guardianId }, data: { userId: existingUser.id } });
        return { guardianId, email: guardian.email, loginReused: true };
      }
      throw new ConflictException('A user with this email already exists');
    }
    const password = generateTemporaryPassword();
    const passwordHash = await hash(password, { algorithm: Algorithm.Argon2id });
    const outcome = await this.prisma.$transaction(async (tx) => {
      return this.createGuardianLoginTx(tx, actor, guardianId, guardian.email as string, passwordHash);
    });
    if (outcome === 'reused') return { guardianId, email: guardian.email, loginReused: true };
    if (outcome !== 'created') throw new ConflictException('A user with this email already exists');
    return { guardianId, email: guardian.email, temporaryPassword: password };
  }

  // ── Internal helpers ────────────────────────────────────────────────────

  private async requireStudent(id: string): Promise<Student> {
    const student = await this.prisma.student.findFirst({ where: { id, deletedAt: null } });
    if (!student) throw new NotFoundException('Student not found');
    return student;
  }

  private async requireAcademicYear(id: string): Promise<AcademicYear> {
    const year = await this.prisma.academicYear.findUnique({ where: { id } });
    if (!year) throw new NotFoundException('Academic year not found');
    return year;
  }

  private async requireClassAndSection(
    academicYearId: string,
    classId: string,
    sectionId: string,
  ): Promise<{ classRow: Class; sectionRow: Section }> {
    const classRow = await this.prisma.class.findFirst({
      where: { id: classId, academicYearId, deletedAt: null },
    });
    if (!classRow) throw new NotFoundException('Class not found in this academic year');
    const sectionRow = await this.prisma.section.findFirst({
      where: { id: sectionId, classId, deletedAt: null },
    });
    if (!sectionRow) throw new NotFoundException('Section not found in this class');
    return { classRow, sectionRow };
  }

  private async loadDetail(id: string, includeDocuments: boolean): Promise<StudentDetail> {
    const row = await this.prisma.student.findUnique({
      where: { id },
      include: {
        enrollments: { include: { class: true, section: true, academicYear: true } },
        guardians: { include: { guardian: true } },
        documents: { include: { file: true, verifiedBy: true } },
      },
    });
    if (!row) throw new NotFoundException('Student not found');
    return toStudentDetail(row, includeDocuments);
  }

  /**
   * Link a guardian to a student inside a transaction. Reuses an existing
   * guardian row when the email matches (one person, one row), otherwise
   * creates it. Returns the link's guardian id.
   */
  private async linkGuardianTx(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    studentId: string,
    g: GuardianInputDto | CreateGuardianDto,
  ): Promise<{ guardianId: string }> {
    let guardianId: string | null = null;
    if (g.email) {
      const existing = await tx.guardian.findFirst({
        where: { email: g.email, deletedAt: null },
        select: { id: true },
      });
      guardianId = existing?.id ?? null;
    }
    if (!guardianId) {
      const created = await tx.guardian.create({
        data: {
          name: g.name,
          relationship: g.relationship,
          phone: g.phone ?? null,
          email: g.email ?? null,
          cnic: g.cnic ?? null,
          whatsapp: g.whatsapp ?? null,
          occupation: g.occupation ?? null,
          address: g.address ?? null,
          createdById: actor.id,
        },
      });
      guardianId = created.id;
    } else if (g.cnic || g.whatsapp) {
      // A guardian matched by email is shared across students: fill in
      // a CNIC / WhatsApp only when the stored value is still empty, so
      // one admission never overwrites another student's contact details.
      const existing = await tx.guardian.findUnique({
        where: { id: guardianId },
        select: { cnic: true, whatsapp: true },
      });
      const fill: { cnic?: string; whatsapp?: string } = {};
      if (g.cnic && !existing?.cnic) fill.cnic = g.cnic;
      if (g.whatsapp && !existing?.whatsapp) fill.whatsapp = g.whatsapp;
      if (Object.keys(fill).length > 0) {
        await tx.guardian.update({ where: { id: guardianId }, data: fill });
      }
    }
    const alreadyLinked = await tx.studentGuardian.findUnique({
      where: { studentId_guardianId: { studentId, guardianId } },
    });
    if (alreadyLinked) throw new ConflictException('This guardian is already linked to the student');
    if (g.isPrimary) {
      await tx.studentGuardian.updateMany({ where: { studentId }, data: { isPrimary: false } });
    }
    await tx.studentGuardian.create({
      data: {
        studentId,
        guardianId,
        isPrimary: g.isPrimary ?? false,
        canPickup: g.canPickup ?? true,
        createdById: actor.id,
      },
    });
    return { guardianId };
  }

  /**
   * Create the PARENT user for a guardian inside a transaction.
   * - 'created': a new user was created (caller returns the temp password).
   * - 'reused': an existing PARENT account was linked; no new password exists.
   * - 'taken': the email belongs to a non-parent account; nothing was created.
   */
  private async createGuardianLoginTx(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    guardianId: string,
    email: string,
    passwordHash: string,
  ): Promise<'created' | 'reused' | 'taken'> {
    const existingUser = await tx.user.findUnique({ where: { email } });
    if (existingUser) {
      // Reuse an existing PARENT account for this email; never create a
      // second login for the same person.
      if (existingUser.role === 'PARENT' && !existingUser.deletedAt) {
        await tx.guardian.update({ where: { id: guardianId }, data: { userId: existingUser.id } });
        return 'reused';
      }
      return 'taken';
    }
    const guardian = await tx.guardian.findUniqueOrThrow({ where: { id: guardianId } });
    const user = await tx.user.create({
      data: {
        email,
        passwordHash,
        role: 'PARENT',
        firstName: guardian.name.split(' ')[0] ?? guardian.name,
        lastName: guardian.name.split(' ').slice(1).join(' ') || 'Guardian',
        phone: guardian.phone ?? null,
        mustChangePassword: true,
        createdById: actor.id,
      },
    });
    await tx.guardian.update({ where: { id: guardianId }, data: { userId: user.id } });
    await this.audit.write({
      actorId: actor.id,
      action: 'GUARDIAN_LOGIN_CREATED',
      entityType: 'Guardian',
      entityId: guardianId,
      after: { email, role: 'PARENT' },
    });
    return 'created';
  }
}
