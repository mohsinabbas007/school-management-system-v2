/**
 * Report-card PDF service test (Module 5).
 *
 * pdf-lib is pure JavaScript with a CommonJS entry point, so the real
 * renderer runs here — this test verifies pdf-lib produces a genuine,
 * openable PDF (header + %%EOF + non-trivial size; the content streams
 * are Flate-compressed, so no plain-text search). The download flow
 * (including on-demand regeneration and reuse) is covered by
 * test/results.e2e-spec.ts.
 */
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { inflateSync } from 'node:zlib';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { ReportCardPdfService } from './report-card-pdf.service';
import type { ReportCardData } from '@sms/shared';

const BASE: ReportCardData = {
  schoolName: '[School Name]',
  examName: 'Mid-Term Examination',
  examType: 'MIDTERM',
  termName: 'Term 2',
  academicYearName: '2026-27',
  student: {
    admissionNo: 'ADM-2026-0001',
    firstName: 'Ayesha',
    lastName: 'Khan',
    className: 'Class-1',
    sectionName: 'A',
    rollNo: 1,
  },
  subjects: [
    { subjectId: 's1', subjectCode: 'ENG', subjectName: 'English', isCore: true, maxMarks: 100, marksObtained: 92, isAbsent: false, percent: 92, grade: 'A+', passed: true },
    { subjectId: 's2', subjectCode: 'MATH', subjectName: 'Mathematics', isCore: true, maxMarks: 100, marksObtained: 85, isAbsent: false, percent: 85, grade: 'A', passed: true },
    { subjectId: 's3', subjectCode: 'SCI', subjectName: 'Science', isCore: true, maxMarks: 100, marksObtained: 0, isAbsent: true, percent: 0, grade: 'F', passed: false },
  ],
  totalObtained: 177,
  totalMax: 300,
  percent: 59,
  grade: 'D',
  positionInClass: 2,
  positionInSection: 1,
  classSize: 2,
  attendance: { workingDays: 40, present: 38, absent: 1, late: 1, leave: 0, percent: 97.5 },
  gradeBands: [
    { grade: 'A+', minPercent: 90, maxPercent: 100 },
    { grade: 'A', minPercent: 80, maxPercent: 89.99 },
    { grade: 'F', minPercent: 0, maxPercent: 39.99 },
  ],
  // Phase 8 — the grading-scale legend is never printed on the card, but
  // a compact previous-term summary is.
  previousTerm: {
    termName: 'Term 1',
    examName: 'First Term Examination',
    totalObtained: 240,
    totalMax: 300,
    percent: 80,
    grade: 'A',
  },
  generatedAt: new Date().toISOString(),
};

describe('ReportCardPdfService', () => {
  let service: ReportCardPdfService;
  let tmpDir: string;
  let prisma: { fileObject: { create: jest.Mock; findUnique: jest.Mock } };

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sms-report-cards-'));
    prisma = { fileObject: { create: jest.fn(), findUnique: jest.fn() } };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportCardPdfService,
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue(tmpDir) } },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();
    service = module.get<ReportCardPdfService>(ReportCardPdfService);
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('renders a real PDF (starts with %PDF, ends with %%EOF, non-trivial size)', async () => {
    const buffer = await service.generate(BASE);
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.toString('ascii').trimEnd().endsWith('%%EOF')).toBe(true);
    expect(buffer.length).toBeGreaterThan(1000);
  });

  it('renders a report card without positions or attendance for a parent view', async () => {
    const buffer = await service.generate({
      ...BASE,
      subjects: [],
      totalObtained: 0,
      totalMax: 0,
      percent: 0,
      grade: 'F',
      positionInClass: null,
      positionInSection: null,
      classSize: 0,
      attendance: null,
      gradeBands: [],
    });
    expect(buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(buffer.toString('ascii').trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('never prints the grading-scale legend, but shows the previous-term summary (Phase 8)', async () => {
    // pdf-lib Flate-compresses content streams, so plain-text search of
    // the bytes never works: inflate the streams, then decode the hex and
    // literal strings pdf-lib writes for each drawn text run (same approach
    // as the Phase 6 receipt currency test).
    const extractPdfText = (buffer: Buffer): string => {
      const latin = buffer.toString('latin1');
      const chunks: string[] = [];
      const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let m: RegExpExecArray | null;
      while ((m = streamRe.exec(latin)) !== null) {
        const raw = Buffer.from(m[1] ?? '', 'latin1');
        try {
          chunks.push(inflateSync(raw).toString('latin1'));
        } catch {
          chunks.push(m[1] ?? '');
        }
      }
      const joined = chunks.join('\n');
      const out: string[] = [];
      for (const h of joined.matchAll(/<([0-9A-Fa-f\s]+)>/g)) {
        const hex = (h[1] ?? '').replace(/\s+/g, '');
        if (hex.length > 0 && hex.length % 2 === 0) out.push(Buffer.from(hex, 'hex').toString('latin1'));
      }
      for (const l of joined.matchAll(/\((?:\\.|[^()\\])*\)/g)) {
        out.push(l[0].slice(1, -1).replace(/\\([()\\])/g, '$1'));
      }
      return out.join(' ');
    };
    const text = extractPdfText(await service.generate(BASE));
    expect(text).not.toContain('Grading scale');
    expect(text).toContain('Previous term');
    expect(text).toContain('Term 1');
    expect(text).toContain('80%');
  });

  it('stores a PDF under report-cards/ and reads it back', async () => {
    const pdf = Buffer.from('%PDF-1.4\n%fake report card\n%%EOF');
    prisma.fileObject.create.mockResolvedValue({ id: 'file-1' });
    const fileId = await service.store('result-1', 'Ayesha Khan', pdf, 'admin-1');
    expect(fileId).toBe('file-1');
    expect(prisma.fileObject.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        storageKey: 'report-cards/result-1.pdf',
        originalName: 'Report Card — Ayesha Khan.pdf',
        mimeType: 'application/pdf',
        sizeBytes: pdf.length,
      }),
    });
    const back = await service.readFile('report-cards/result-1.pdf');
    expect(back).toEqual(pdf);
  });

  it('returns null when the stored file is missing on disk', async () => {
    await expect(service.readFile('report-cards/NOPE.pdf')).resolves.toBeNull();
  });
});
