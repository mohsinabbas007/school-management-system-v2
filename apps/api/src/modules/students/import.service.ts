import { BadRequestException, Injectable } from '@nestjs/common';
import { resolveUploadsDir } from '../../common/uploads-dir';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as XLSX from 'xlsx';
import type { AcademicYear } from '@prisma/client';
import {
  BLOOD_GROUPS,
  GENDERS,
  GUARDIAN_RELATIONSHIPS,
  type BloodGroup,
  type Gender,
  type GuardianRelationship,
} from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type {
  CreateStudentDto,
  StudentQueryDto,
} from './dto/students.dto';
import { StudentsService } from './students.service';

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_FILE_MB = 10;
export const MAX_EXPORT_ROWS = 5000;

export interface ImportRowError {
  row: number;
  field?: string;
  message: string;
}

export interface ImportPreviewRow {
  row: number;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  admissionNo: string | null;
  className: string;
  sectionName: string;
  guardianName: string | null;
  valid: boolean;
  errors: string[];
}

export interface ImportDryRunResult {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  errors: ImportRowError[];
  preview: ImportPreviewRow[];
}

export interface ImportCommitResult {
  batchId: string;
  created: number;
  skipped: number;
  failed: number;
  errors: ImportRowError[];
}

/** One parsed, validated row ready to create. */
interface ValidatedRow {
  row: number;
  dto: CreateStudentDto;
  preview: ImportPreviewRow;
}

const HEADER_ALIASES: Readonly<Record<string, string>> = {
  'first name': 'firstName',
  firstname: 'firstName',
  'last name': 'lastName',
  lastname: 'lastName',
  'date of birth': 'dateOfBirth',
  dob: 'dateOfBirth',
  'birth date': 'dateOfBirth',
  gender: 'gender',
  'admission no': 'admissionNo',
  'admission number': 'admissionNo',
  admission_no: 'admissionNo',
  email: 'email',
  phone: 'phone',
  class: 'className',
  section: 'sectionName',
  'roll no': 'rollNo',
  'roll number': 'rollNo',
  'guardian name': 'guardianName',
  'guardian relationship': 'guardianRelationship',
  relationship: 'guardianRelationship',
  'guardian phone': 'guardianPhone',
  'guardian email': 'guardianEmail',
  address: 'address',
  'admission date': 'admissionDate',
  'blood group': 'bloodGroup',
};

const REQUIRED_COLUMNS = ['firstName', 'lastName', 'dateOfBirth', 'gender', 'className', 'sectionName'];

const TEMPLATE_HEADERS = [
  'First Name',
  'Last Name',
  'Date of Birth',
  'Gender',
  'Admission No',
  'Email',
  'Phone',
  'Class',
  'Section',
  'Roll No',
  'Guardian Name',
  'Guardian Relationship',
  'Guardian Phone',
  'Guardian Email',
  'Address',
  'Admission Date',
  'Blood Group',
];

const GENDERS_LIST = GENDERS as readonly string[];
const RELATIONSHIPS_LIST = GUARDIAN_RELATIONSHIPS as readonly string[];

/** Accepts both the stored form (A_POS) and the human form (A+) from a spreadsheet. */
function normalizeBloodGroup(raw: string): BloodGroup | null {
  const v = raw.trim().toUpperCase().replace(/−/g, '-');
  if ((BLOOD_GROUPS as readonly string[]).includes(v)) return v as BloodGroup;
  const display: Record<string, BloodGroup> = {
    'A+': 'A_POS', 'A-': 'A_NEG',
    'B+': 'B_POS', 'B-': 'B_NEG',
    'AB+': 'AB_POS', 'AB-': 'AB_NEG',
    'O+': 'O_POS', 'O-': 'O_NEG',
  };
  return display[v] ?? null;
}

function asString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

function parseDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  const text = asString(value);
  if (!text) return null;
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toIsoDate(value: unknown): string | null {
  const d = parseDate(value);
  return d ? d.toISOString().slice(0, 10) : null;
}

/**
 * Bulk student import (architecture §7): a two-phase flow. The dry run
 * validates every row and returns a full per-row error report without
 * writing anything; the commit then creates only the valid rows and
 * reports the rest. This is a deliberate, documented deviation from the
 * architecture's "a failed file commits nothing" line — the dry-run
 * preview preserves the no-surprises intent while letting a school import
 * the good rows instead of losing the whole file to one typo.
 *
 * Imports never create guardian logins; an admin creates those afterwards
 * from the student profile.
 */
@Injectable()
export class ImportService {
  private readonly uploadsDir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

  // ── File parsing ────────────────────────────────────────────────────────

  /** Parse an .xlsx/.xls/.csv buffer into raw rows keyed by canonical field name. */
  parseFile(file: Express.Multer.File): Array<Record<string, unknown> & { __row: number }> {
    if (!file) throw new BadRequestException('No file was uploaded');
    if (file.size > MAX_IMPORT_FILE_MB * 1024 * 1024) {
      throw new BadRequestException(`File is too large (max ${MAX_IMPORT_FILE_MB} MB)`);
    }
    const isCsv = /\.csv$/i.test(file.originalname);
    let workbook: XLSX.WorkBook;
    try {
      workbook = isCsv
        ? XLSX.read(file.buffer.toString('utf-8'), { type: 'string', cellDates: true })
        : XLSX.read(file.buffer, { type: 'buffer', cellDates: true });
    } catch {
      throw new BadRequestException('Could not read this file — upload an .xlsx or .csv file');
    }
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) throw new BadRequestException('The file has no sheets');
    const sheet = workbook.Sheets[firstSheetName];
    if (!sheet) throw new BadRequestException('The file has no sheets');
    const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
    if (grid.length === 0) throw new BadRequestException('The file is empty');
    const headerRow = grid[0]!;
    const columns = headerRow.map((cell) => {
      const key = asString(cell).toLowerCase().replace(/_/g, ' ');
      return HEADER_ALIASES[key] ?? HEADER_ALIASES[asString(cell).toLowerCase()] ?? null;
    });
    const missing = REQUIRED_COLUMNS.filter((c) => !columns.includes(c));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Missing required columns: ${missing.join(', ')}. Download the template for the expected format.`,
      );
    }
    const rows: Array<Record<string, unknown> & { __row: number }> = [];
    for (let i = 1; i < grid.length; i++) {
      const raw = grid[i]!;
      const row: Record<string, unknown> & { __row: number } = { __row: i + 1 };
      let hasAnyValue = false;
      columns.forEach((field, colIdx) => {
        if (!field) return;
        const value = raw[colIdx];
        row[field] = value;
        if (asString(value) !== '') hasAnyValue = true;
      });
      if (hasAnyValue) rows.push(row);
    }
    if (rows.length === 0) throw new BadRequestException('The file has no data rows');
    if (rows.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(`Too many rows (max ${MAX_IMPORT_ROWS})`);
    }
    return rows;
  }

  // ── Validation ──────────────────────────────────────────────────────────

  private async validateRows(
    rows: Array<Record<string, unknown> & { __row: number }>,
    year: AcademicYear,
  ): Promise<{ valid: ValidatedRow[]; errors: ImportRowError[]; preview: ImportPreviewRow[] }> {
    const classes = await this.prisma.class.findMany({
      where: { academicYearId: year.id, deletedAt: null },
      include: { sections: { where: { deletedAt: null } } },
    });
    const classByName = new Map(classes.map((c) => [c.name.toLowerCase(), c]));
    const existingAdmissionNos = new Set(
      (await this.prisma.student.findMany({ select: { admissionNo: true } })).map((s) => s.admissionNo),
    );
    const existingRollNos = new Set(
      (await this.prisma.enrollment.findMany({
        where: { academicYearId: year.id, rollNo: { not: null } },
        select: { classId: true, sectionId: true, rollNo: true },
      })).map((e) => `${e.classId}|${e.sectionId}|${e.rollNo}`),
    );
    const seenAdmissionNos = new Set<string>();
    const seenRollNos = new Set<string>();

    const valid: ValidatedRow[] = [];
    const errors: ImportRowError[] = [];
    const preview: ImportPreviewRow[] = [];

    for (const row of rows) {
      const rowErrors: ImportRowError[] = [];
      const err = (field: string, message: string): void => {
        rowErrors.push({ row: row.__row, field, message });
      };
      const firstName = asString(row.firstName);
      const lastName = asString(row.lastName);
      const genderRaw = asString(row.gender).toUpperCase();
      const className = asString(row.className);
      const sectionName = asString(row.sectionName);
      const admissionNo = asString(row.admissionNo) || null;
      const email = asString(row.email) || null;
      const phone = asString(row.phone) || null;
      const guardianName = asString(row.guardianName) || null;
      const guardianRelationshipRaw = asString(row.guardianRelationship).toUpperCase();
      const guardianPhone = asString(row.guardianPhone) || null;
      const guardianEmail = asString(row.guardianEmail) || null;
      const rollNoRaw = asString(row.rollNo);

      if (!firstName) err('firstName', 'First name is required');
      if (firstName.length > 100) err('firstName', 'First name is too long');
      if (!lastName) err('lastName', 'Last name is required');
      if (lastName.length > 100) err('lastName', 'Last name is too long');
      const dob = parseDate(row.dateOfBirth);
      if (!dob) {
        err('dateOfBirth', 'Date of birth is required and must be a valid date');
      } else if (dob.getTime() > Date.now()) {
        err('dateOfBirth', 'Date of birth cannot be in the future');
      } else if (dob.getFullYear() < 1990) {
        err('dateOfBirth', 'Date of birth looks implausible');
      }
      const gender = GENDERS_LIST.includes(genderRaw) ? (genderRaw as Gender) : null;
      if (!gender) err('gender', `Gender must be one of: ${GENDERS.join(', ')}`);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) err('email', 'Email address is invalid');
      if (phone && phone.replace(/[\d+\s()-]/g, '').length > 0) err('phone', 'Phone number is invalid');
      if (admissionNo) {
        if (existingAdmissionNos.has(admissionNo)) err('admissionNo', `Admission number ${admissionNo} already exists`);
        else if (seenAdmissionNos.has(admissionNo)) err('admissionNo', `Admission number ${admissionNo} appears twice in this file`);
        else seenAdmissionNos.add(admissionNo);
      }

      let classId: string | null = null;
      let sectionId: string | null = null;
      if (!className) {
        err('className', 'Class is required');
      } else {
        const cls = classByName.get(className.toLowerCase());
        if (!cls) {
          err('className', `Class "${className}" does not exist in ${year.name}`);
        } else {
          classId = cls.id;
          if (!sectionName) {
            err('sectionName', 'Section is required');
          } else {
            const section = cls.sections.find((s) => s.name.toLowerCase() === sectionName.toLowerCase());
            if (!section) {
              err('sectionName', `Section "${sectionName}" does not exist in class ${className}`);
            } else {
              sectionId = section.id;
            }
          }
        }
      }

      let rollNo: number | null = null;
      if (rollNoRaw) {
        const n = Number(rollNoRaw);
        if (!Number.isInteger(n) || n < 1) {
          err('rollNo', 'Roll number must be a whole number of 1 or more');
        } else if (classId && sectionId) {
          const key = `${classId}|${sectionId}|${n}`;
          if (existingRollNos.has(key)) err('rollNo', `Roll number ${n} is already taken in ${className} ${sectionName}`);
          else if (seenRollNos.has(key)) err('rollNo', `Roll number ${n} appears twice in this file for ${className} ${sectionName}`);
          else {
            seenRollNos.add(key);
            rollNo = n;
          }
        }
      }

      const guardianRelationship = guardianRelationshipRaw
        ? (RELATIONSHIPS_LIST.includes(guardianRelationshipRaw)
          ? (guardianRelationshipRaw as GuardianRelationship)
          : null)
        : null;
      if (guardianRelationshipRaw && !guardianRelationship) {
        err('guardianRelationship', `Guardian relationship must be one of: ${GUARDIAN_RELATIONSHIPS.join(', ')}`);
      }
      if (guardianRelationshipRaw && !guardianName) {
        err('guardianName', 'Guardian name is required when a relationship is given');
      }
      if (guardianEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guardianEmail)) {
        err('guardianEmail', 'Guardian email address is invalid');
      }
      if (guardianPhone && guardianPhone.replace(/[\d+\s()-]/g, '').length > 0) {
        err('guardianPhone', 'Guardian phone number is invalid');
      }
      const admissionDate = toIsoDate(row.admissionDate);
      if (row.admissionDate && !admissionDate) err('admissionDate', 'Admission date must be a valid date');
      const bloodGroup = asString(row.bloodGroup) ? normalizeBloodGroup(asString(row.bloodGroup)) : null;
      if (asString(row.bloodGroup) && !bloodGroup) {
        err('bloodGroup', 'Blood group must be one of A+, A-, B+, B-, AB+, AB-, O+, O-');
      }

      const previewRow: ImportPreviewRow = {
        row: row.__row,
        firstName,
        lastName,
        dateOfBirth: toIsoDate(row.dateOfBirth) ?? asString(row.dateOfBirth),
        gender: genderRaw,
        admissionNo,
        className,
        sectionName,
        guardianName,
        valid: rowErrors.length === 0,
        errors: rowErrors.map((e) => e.message),
      };
      preview.push(previewRow);
      errors.push(...rowErrors);

      if (rowErrors.length === 0 && classId && sectionId && gender && dob) {
        const dto: CreateStudentDto = {
          firstName,
          lastName,
          dateOfBirth: dob.toISOString().slice(0, 10),
          gender,
          bloodGroup: bloodGroup ?? undefined,
          email: email ?? undefined,
          phone: phone ?? undefined,
          address: asString(row.address) || undefined,
          admissionDate: admissionDate ?? undefined,
          admissionNo: admissionNo ?? undefined,
          enrollment: { classId, sectionId, rollNo: rollNo ?? undefined },
          guardians: guardianName
            ? [
                {
                  name: guardianName,
                  relationship: guardianRelationship ?? 'OTHER',
                  phone: guardianPhone ?? undefined,
                  email: guardianEmail ?? undefined,
                  isPrimary: true,
                },
              ]
            : [],
        };
        valid.push({ row: row.__row, dto, preview: previewRow });
      }
    }
    return { valid, errors, preview };
  }

  // ── Dry run + commit ────────────────────────────────────────────────────

  async dryRun(actor: AuthenticatedUser, file: Express.Multer.File): Promise<ImportDryRunResult> {
    const year = await this.students.currentAcademicYear();
    const rows = this.parseFile(file);
    const { valid, errors, preview } = await this.validateRows(rows, year);
    return {
      totalRows: rows.length,
      validRows: valid.length,
      invalidRows: rows.length - valid.length,
      errors,
      preview,
    };
  }

  async commit(actor: AuthenticatedUser, file: Express.Multer.File): Promise<ImportCommitResult> {
    const year = await this.students.currentAcademicYear();
    const rows = this.parseFile(file);
    const { valid, errors } = await this.validateRows(rows, year);
    let created = 0;
    const commitErrors: ImportRowError[] = [...errors];
    for (const item of valid) {
      try {
        await this.students.create(actor, item.dto);
        created++;
      } catch (err) {
        commitErrors.push({
          row: item.row,
          message: err instanceof Error ? err.message : 'Could not create this student',
        });
      }
    }
    const failed = commitErrors.length;
    const status = failed === 0 ? 'COMPLETED' : created > 0 ? 'PARTIAL' : 'FAILED';
    // The batch is the record of a finished import (there is no PROCESSING
    // status in the schema) — it is written once, with the final outcome.
    // The source file is kept as a FileObject so the batch can be traced
    // back to exactly what was uploaded; if storing it fails, the import
    // itself still stands.
    let fileId: string | null = null;
    try {
      const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      const storageKey = `imports/${randomUUID()}-${safeName}`;
      const filePath = path.join(this.uploadsDir, storageKey);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, file.buffer);
      const fileObject = await this.prisma.fileObject.create({
        data: {
          storageKey,
          originalName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          uploadedById: actor.id,
        },
      });
      fileId = fileObject.id;
    } catch {
      fileId = null;
    }
    const batch = await this.prisma.importBatch.create({
      data: {
        fileId,
        academicYearId: year.id,
        totalRows: rows.length,
        validRows: valid.length,
        errorRows: rows.length - valid.length,
        status,
        errors: commitErrors as unknown as object,
        createdById: actor.id,
      },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'STUDENT_IMPORT_COMPLETED',
      entityType: 'ImportBatch',
      entityId: batch.id,
      after: { totalRows: rows.length, created, failed, fileName: file.originalname },
    });
    return { batchId: batch.id, created, skipped: rows.length - valid.length, failed, errors: commitErrors };
  }

  // ── Export + template ───────────────────────────────────────────────────

  async exportStudents(actor: AuthenticatedUser, query: StudentQueryDto, format: 'xlsx' | 'csv'): Promise<Buffer> {
    const { data } = await this.students.list(actor, { ...query, page: 1, pageSize: MAX_EXPORT_ROWS });
    const rows = data.map((s) => ({
      'Admission No': s.admissionNo,
      'First Name': s.firstName,
      'Last Name': s.lastName,
      'Date of Birth': s.dateOfBirth,
      Gender: s.gender,
      Email: s.email ?? '',
      Phone: s.phone ?? '',
      Class: s.currentEnrollment?.className ?? '',
      Section: s.currentEnrollment?.sectionName ?? '',
      'Roll No': s.currentEnrollment?.rollNo ?? '',
      Status: s.status,
      'Admission Date': s.admissionDate,
    }));
    const sheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Students');
    return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: format }));
  }

  template(): Buffer {
    const sheet = XLSX.utils.aoa_to_sheet([
      TEMPLATE_HEADERS,
      [
        'Ayesha',
        'Khan',
        '2015-03-12',
        'FEMALE',
        '',
        'ayesha.khan@example.com',
        '+92 300 000 0000',
        'Class-1',
        'A',
        '',
        'Ahmed Khan',
        'FATHER',
        '+92 300 000 0001',
        'ahmed.khan@example.com',
        'Lahore',
        '2026-08-15',
        'O+',
      ],
    ]);
    sheet['!cols'] = TEMPLATE_HEADERS.map(() => ({ wch: 18 }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, 'Students');
    return Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
  }
}
