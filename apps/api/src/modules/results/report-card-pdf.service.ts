import { Injectable, Logger } from '@nestjs/common';
import { resolveUploadsDir } from '../../common/uploads-dir';
import { ConfigService } from '@nestjs/config';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { ReportCardData } from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Report-card PDFs (Module 5).
 *
 * Rendered with pdf-lib (pure JavaScript — the same library proven in
 * Module 4; pdfkit broke every Jest suite because fontkit is ESM-only).
 * A generated PDF is stored under UPLOADS_DIR/report-cards/ as a
 * FileObject linked to the Result (Result.reportCardFileId). If the stored
 * file is missing the download path regenerates it on demand and stores
 * it. Marks are locked while an exam is PUBLISHED, so a stored report
 * card stays valid; when marks change (exam re-opened) the link is
 * cleared so the next download regenerates.
 */
@Injectable()
export class ReportCardPdfService {
  private readonly logger = new Logger(ReportCardPdfService.name);
  private readonly uploadsDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

  /** Render a report card PDF and return it as a Buffer. */
  async generate(data: ReportCardData): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

    const margin = 56;
    const right = page.getWidth() - margin;
    let y = page.getHeight() - margin;

    const fmtDate = (d: Date | string) =>
      new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(
        new Date(d),
      );

    const text = (
      str: string,
      opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; x?: number; maxWidth?: number } = {},
    ) => {
      const size = opts.size ?? 10;
      const font = opts.font ?? helvetica;
      page.drawText(str, {
        x: opts.x ?? margin,
        y: y - size,
        size,
        font,
        color: opts.color ?? rgb(0, 0, 0),
        maxWidth: opts.maxWidth,
      });
      y -= size + 4;
    };

    const line = () => {
      page.drawLine({
        start: { x: margin, y },
        end: { x: right, y },
        thickness: 0.5,
        color: rgb(0.6, 0.6, 0.6),
      });
      y -= 14;
    };

    const row = (label: string, value: string, bold = false) => {
      const font = bold ? helveticaBold : helvetica;
      const rowY = y;
      page.drawText(label, { x: margin, y: rowY - 10, size: 10, font });
      const width = font.widthOfTextAtSize(value, 10);
      page.drawText(value, { x: right - width, y: rowY - 10, size: 10, font });
      y -= 18;
    };

    const tableRow = (cols: { text: string; x: number; bold?: boolean }[], size = 10) => {
      const rowY = y;
      for (const col of cols) {
        page.drawText(col.text, {
          x: col.x,
          y: rowY - size,
          size,
          font: col.bold ? helveticaBold : helvetica,
        });
      }
      y -= size + 8;
    };

    // ── Header ──────────────────────────────────────────────────────────
    text(data.schoolName, { size: 20, font: helveticaBold });
    y -= 4;
    text('REPORT CARD', { size: 13, font: helveticaBold });
    y -= 4;
    text(`${data.examName} — ${data.academicYearName}${data.termName ? ` (${data.termName})` : ''}`);
    text(`Generated: ${fmtDate(data.generatedAt)}`);
    y -= 4;
    line();

    // ── Student ─────────────────────────────────────────────────────────
    text('Student', { size: 11, font: helveticaBold });
    text(
      `${data.student.firstName} ${data.student.lastName}  (${data.student.admissionNo})`,
    );
    text(
      `Class: ${data.student.className} — ${data.student.sectionName}` +
        (data.student.rollNo !== null ? `  •  Roll No: ${data.student.rollNo}` : ''),
    );
    y -= 8;

    // ── Subject table ───────────────────────────────────────────────────
    text('Subject results', { size: 11, font: helveticaBold });
    const colSubject = margin;
    const colMax = 300;
    const colObtained = 360;
    const colPercent = 420;
    const colGrade = 470;
    tableRow(
      [
        { text: 'Subject', x: colSubject, bold: true },
        { text: 'Max', x: colMax, bold: true },
        { text: 'Obtained', x: colObtained, bold: true },
        { text: '%', x: colPercent, bold: true },
        { text: 'Grade', x: colGrade, bold: true },
      ],
      10,
    );
    for (const s of data.subjects) {
      tableRow([
        { text: `${s.subjectName} (${s.subjectCode})${s.isAbsent ? ' — Absent' : ''}`, x: colSubject },
        { text: String(s.maxMarks), x: colMax },
        { text: s.marksObtained === null ? '—' : String(s.marksObtained), x: colObtained },
        { text: s.percent === null ? '—' : `${s.percent}%`, x: colPercent },
        { text: s.grade ?? '—', x: colGrade },
      ]);
    }
    line();

    // ── Totals ──────────────────────────────────────────────────────────
    row('Total obtained', `${data.totalObtained} / ${data.totalMax}`);
    row('Overall percentage', `${data.percent}%`, true);
    row('Overall grade', data.grade, true);
    if (data.positionInClass !== null) {
      row(
        'Position in class',
        `${data.positionInClass}${data.classSize > 0 ? ` of ${data.classSize}` : ''}`,
      );
    }
    if (data.positionInSection !== null) {
      row('Position in section', String(data.positionInSection));
    }
    y -= 6;

    // ── Previous term (Phase 8) ─────────────────────────────────────────
    // A compact 1st-Term summary on the card. The grading-scale legend
    // itself is never printed (removed in Phase 8).
    if (data.previousTerm) {
      const p = data.previousTerm;
      text('Previous term', { size: 11, font: helveticaBold });
      text(
        `${p.termName} — ${p.examName}: ${p.totalObtained} / ${p.totalMax}  •  ${p.percent}%  •  Grade ${p.grade}`,
      );
      y -= 8;
    }

    // ── Attendance ──────────────────────────────────────────────────────
    if (data.attendance) {
      text('Attendance (this term)', { size: 11, font: helveticaBold });
      const a = data.attendance;
      text(
        `Working days: ${a.workingDays}  •  Present: ${a.present}  •  Absent: ${a.absent}  •  Late: ${a.late}  •  Leave: ${a.leave}` +
          (a.percent !== null ? `  •  Attendance: ${a.percent}%` : ''),
      );
      y -= 8;
    }

    // ── Footer ──────────────────────────────────────────────────────────
    const footer = 'This is a computer-generated report card and does not require a signature.';
    const footerWidth = helveticaOblique.widthOfTextAtSize(footer, 9);
    page.drawText(footer, {
      x: (page.getWidth() - footerWidth) / 2,
      y: y - 9,
      size: 9,
      font: helveticaOblique,
      color: rgb(0.42, 0.45, 0.5),
    });

    const bytes = await pdfDoc.save();
    return Buffer.from(bytes);
  }

  /**
   * Store a generated report-card PDF under UPLOADS_DIR/report-cards/ and
   * return the FileObject id. The storageKey uses the result id (not the
   * student/exam name) so two environments sharing one uploads directory
   * can never collide on a filename.
   */
  async store(resultId: string, studentName: string, buffer: Buffer, actorId: string): Promise<string> {
    const dir = path.join(this.uploadsDir, 'report-cards');
    await fs.mkdir(dir, { recursive: true });
    const storageKey = `report-cards/${resultId}.pdf`;
    await fs.writeFile(path.join(this.uploadsDir, storageKey), buffer);
    const file = await this.prisma.fileObject.create({
      data: {
        storageKey,
        originalName: `Report Card — ${studentName}.pdf`,
        mimeType: 'application/pdf',
        sizeBytes: buffer.length,
        uploadedById: actorId,
      },
    });
    return file.id;
  }

  /** Read a stored file back (null when the file is missing on disk). */
  async readFile(storageKey: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(path.join(this.uploadsDir, storageKey));
    } catch (error) {
      this.logger.warn(`Report card file missing on disk: ${storageKey} (${String(error)})`);
      return null;
    }
  }
}
