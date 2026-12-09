import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import * as XLSX from 'xlsx';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ImportService } from './import.service';
import { StudentsService } from './students.service';

/**
 * Unit tests for the bulk-import parser and row validator (mocked Prisma).
 * The commit path (real creates) is covered by test/students.e2e-spec.ts.
 */
describe('ImportService', () => {
  let service: ImportService;
  let prisma: {
    class: { findMany: jest.Mock };
    student: { findMany: jest.Mock };
    enrollment: { findMany: jest.Mock };
    importBatch: { create: jest.Mock };
    fileObject: { create: jest.Mock };
  };

  const actor = {
    id: 'admin-1',
    email: 'admin@school.local',
    role: 'SUPER_ADMIN' as const,
    firstName: 'Super',
    lastName: 'Admin',
  };
  const year = {
    id: 'year-1',
    name: '2026-27',
    startDate: new Date('2026-08-01'),
    endDate: new Date('2027-06-30'),
    isCurrent: true,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: null,
  };

  const HEADERS = ['First Name', 'Last Name', 'Date of Birth', 'Gender', 'Class', 'Section'];

  function xlsxBuffer(rows: unknown[][]): Buffer {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Students');
    return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  }

  function csvBuffer(text: string): Buffer {
    return Buffer.from(text, 'utf-8');
  }

  function file(buffer: Buffer, name = 'import.xlsx'): Express.Multer.File {
    return {
      buffer,
      originalname: name,
      mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: buffer.length,
    } as Express.Multer.File;
  }

  beforeEach(async () => {
    prisma = {
      class: { findMany: jest.fn() },
      student: { findMany: jest.fn() },
      enrollment: { findMany: jest.fn() },
      importBatch: { create: jest.fn() },
      fileObject: { create: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ImportService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuditService, useValue: { write: jest.fn() } },
        {
          provide: StudentsService,
          useValue: {
            currentAcademicYear: jest.fn().mockResolvedValue(year),
            create: jest.fn(),
            list: jest.fn(),
          },
        },
        { provide: ConfigService, useValue: { get: jest.fn((_key: string, fallback?: unknown) => fallback) } },
      ],
    }).compile();

    service = module.get<ImportService>(ImportService);
  });

  function mockLookups(
    classes: Array<{ id: string; name: string; sections: Array<{ id: string; name: string }> }> = [
      { id: 'class-1', name: 'Class-1', sections: [{ id: 'section-1', name: 'A' }] },
    ],
    admissionNos: string[] = [],
    rollNos: Array<{ classId: string; sectionId: string; rollNo: number }> = [],
  ): void {
    prisma.class.findMany.mockResolvedValue(classes);
    prisma.student.findMany.mockResolvedValue(admissionNos.map((admissionNo) => ({ admissionNo })));
    prisma.enrollment.findMany.mockResolvedValue(rollNos);
  }

  describe('parseFile', () => {
    it('parses an xlsx file into rows keyed by canonical field name', () => {
      const rows = service.parseFile(
        file(xlsxBuffer([HEADERS, ['Ayesha', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A']])),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ firstName: 'Ayesha', lastName: 'Khan', gender: 'FEMALE', __row: 2 });
    });

    it('parses a csv file', () => {
      const rows = service.parseFile(
        file(csvBuffer('First Name,Last Name,Date of Birth,Gender,Class,Section\nOmar,Ali,2019-05-02,MALE,Class-1,A\n'), 'import.csv'),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ firstName: 'Omar', lastName: 'Ali', className: 'Class-1' });
    });

    it('skips blank rows', () => {
      const rows = service.parseFile(
        file(xlsxBuffer([HEADERS, ['Ayesha', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A'], ['', '', '', '', '', '']])),
      );
      expect(rows).toHaveLength(1);
    });

    it('rejects a file missing required columns', () => {
      expect(() =>
        service.parseFile(file(xlsxBuffer([['First Name', 'Last Name'], ['Ayesha', 'Khan']]))),
      ).toThrow(BadRequestException);
    });

    it('rejects an empty file', () => {
      expect(() => service.parseFile(file(xlsxBuffer([])))).toThrow(BadRequestException);
    });

    it('rejects a file with more than 2000 rows', () => {
      const rows: unknown[][] = [HEADERS];
      for (let i = 0; i < 2001; i++) rows.push(['A', 'B', '2019-01-01', 'FEMALE', 'Class-1', 'A']);
      expect(() => service.parseFile(file(xlsxBuffer(rows)))).toThrow(/Too many rows/);
    });
  });

  describe('dryRun', () => {
    it('accepts a good row and reports each bad row with its errors', async () => {
      mockLookups();
      const buffer = xlsxBuffer([
        [...HEADERS, 'Admission No'],
        ['Ayesha', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A', ''],
        ['', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A', ''],
        ['Omar', 'Ali', 'not-a-date', 'MALE', 'Class-9', 'A', ''],
      ]);
      const result = await service.dryRun(actor, file(buffer));
      expect(result.totalRows).toBe(3);
      expect(result.validRows).toBe(1);
      expect(result.invalidRows).toBe(2);
      const messages = result.errors.map((e) => e.message);
      expect(messages).toContain('First name is required');
      expect(messages).toContain('Date of birth is required and must be a valid date');
      expect(messages).toContain('Class "Class-9" does not exist in 2026-27');
      expect(result.preview[0]?.valid).toBe(true);
      expect(result.preview[1]?.valid).toBe(false);
    });

    it('accepts O+ blood groups and a SIBLING guardian relationship', async () => {
      mockLookups();
      const buffer = xlsxBuffer([
        [...HEADERS, 'Blood Group', 'Guardian Name', 'Guardian Relationship'],
        ['Ayesha', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A', 'O+', 'Sara Khan', 'SIBLING'],
      ]);
      const result = await service.dryRun(actor, file(buffer));
      expect(result.validRows).toBe(1);
      expect(result.errors).toHaveLength(0);
    });

    it('flags a duplicate admission number inside the file', async () => {
      mockLookups();
      const buffer = xlsxBuffer([
        [...HEADERS, 'Admission No'],
        ['Ayesha', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A', 'ADM-2026-0001'],
        ['Omar', 'Ali', '2019-05-02', 'MALE', 'Class-1', 'A', 'ADM-2026-0001'],
      ]);
      const result = await service.dryRun(actor, file(buffer));
      expect(result.validRows).toBe(1);
      expect(result.errors.map((e) => e.message)).toContain(
        'Admission number ADM-2026-0001 appears twice in this file',
      );
    });

    it('flags an admission number that already exists', async () => {
      mockLookups(undefined, ['ADM-2026-0001']);
      const buffer = xlsxBuffer([
        [...HEADERS, 'Admission No'],
        ['Ayesha', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A', 'ADM-2026-0001'],
      ]);
      const result = await service.dryRun(actor, file(buffer));
      expect(result.validRows).toBe(0);
      expect(result.errors.map((e) => e.message)).toContain('Admission number ADM-2026-0001 already exists');
    });

    it('flags a roll number already taken in the section', async () => {
      mockLookups(undefined, [], [{ classId: 'class-1', sectionId: 'section-1', rollNo: 1 }]);
      const buffer = xlsxBuffer([
        [...HEADERS, 'Roll No'],
        ['Ayesha', 'Khan', '2019-03-12', 'FEMALE', 'Class-1', 'A', '1'],
      ]);
      const result = await service.dryRun(actor, file(buffer));
      expect(result.validRows).toBe(0);
      expect(result.errors.map((e) => e.message)).toContain('Roll number 1 is already taken in Class-1 A');
    });

    it('flags a future date of birth and an invalid guardian email', async () => {
      mockLookups();
      const buffer = xlsxBuffer([
        [...HEADERS, 'Guardian Name', 'Guardian Email'],
        ['Ayesha', 'Khan', '2030-03-12', 'FEMALE', 'Class-1', 'A', 'Ahmed Khan', 'not-an-email'],
      ]);
      const result = await service.dryRun(actor, file(buffer));
      expect(result.validRows).toBe(0);
      const messages = result.errors.map((e) => e.message);
      expect(messages).toContain('Date of birth cannot be in the future');
      expect(messages).toContain('Guardian email address is invalid');
    });
  });
});
