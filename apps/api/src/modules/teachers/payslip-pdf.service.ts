import { Injectable, Logger } from '@nestjs/common';
import { resolveUploadsDir } from '../../common/uploads-dir';
import { ConfigService } from '@nestjs/config';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { formatMoney } from '@sms/shared';
import { PrismaService } from '../../prisma/prisma.service';

export interface PayslipPdfData {
  schoolName: string;
  slipNo: string;
  month: number;
  year: number;
  teacherName: string;
  employeeNo: string;
  designation: string;
  baseMinor: number;
  allowances: { name: string; amountMinor: number }[];
  deductions: { name: string; amountMinor: number }[];
  grossMinor: number;
  deductionsMinor: number;
  advanceRecoveredMinor: number;
  netMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  status: string;
  paidAt: Date | null;
  currency: string;
  receiptFooter: string | null;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/**
 * Salary-slip PDFs (Module 6).
 *
 * Rendered with pdf-lib (pure JavaScript — loads under jest as well as in
 * production; pdfkit broke every Jest suite in Module 4, so it is not
 * used here). A generated PDF is stored under UPLOADS_DIR/payslips/ as a
 * FileObject; a missing file is regenerated on demand at download time.
 */
@Injectable()
export class PayslipPdfService {
  private readonly logger = new Logger(PayslipPdfService.name);
  private readonly uploadsDir: string;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
  }

  /** Render a salary slip PDF and return it as a Buffer. */
  async generate(data: PayslipPdfData): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([595.28, 841.89]); // A4
    const helvetica = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const helveticaBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const helveticaOblique = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

    const money = (minor: number) => formatMoney(minor, data.currency);
    const fmtDate = (d: Date) =>
      new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);

    const margin = 56;
    const right = page.getWidth() - margin;
    let y = page.getHeight() - margin;

    const text = (
      str: string,
      opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; x?: number } = {},
    ) => {
      const size = opts.size ?? 10;
      const font = opts.font ?? helvetica;
      page.drawText(str, {
        x: opts.x ?? margin,
        y: y - size,
        size,
        font,
        color: opts.color ?? rgb(0, 0, 0),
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

    // ── Header ──────────────────────────────────────────────────────────
    text(data.schoolName, { size: 20, font: helveticaBold });
    y -= 4;
    text('SALARY SLIP', { size: 13, font: helveticaBold });
    y -= 4;
    text(`Slip No: ${data.slipNo}`);
    text(`Pay period: ${MONTH_NAMES[data.month - 1]} ${data.year}`);
    y -= 4;
    line();

    // ── Teacher ─────────────────────────────────────────────────────────
    text(data.teacherName, { size: 11, font: helveticaBold });
    text(`Employee No: ${data.employeeNo}`);
    text(`Designation: ${data.designation}`);
    y -= 8;

    // ── Earnings ────────────────────────────────────────────────────────
    text('Earnings', { size: 11, font: helveticaBold });
    row('Base salary', money(data.baseMinor));
    for (const allowance of data.allowances) {
      row(allowance.name, money(allowance.amountMinor));
    }
    row('Gross pay', money(data.grossMinor), true);
    y -= 4;
    line();

    // ── Deductions ──────────────────────────────────────────────────────
    text('Deductions', { size: 11, font: helveticaBold });
    if (data.deductions.length === 0) {
      text('No deductions', { color: rgb(0.42, 0.45, 0.5) });
    }
    for (const deduction of data.deductions) {
      row(deduction.name, money(deduction.amountMinor));
    }
    if (data.advanceRecoveredMinor > 0) {
      row('Advance recovered', money(data.advanceRecoveredMinor));
    }
    row('Total deductions', money(data.deductionsMinor + data.advanceRecoveredMinor), true);
    y -= 4;
    line();

    // ── Net ─────────────────────────────────────────────────────────────
    row('Net pay', money(data.netMinor), true);
    row('Paid to date', money(data.paidMinor));
    row('Outstanding', money(data.outstandingMinor), true);
    text(`Payment status: ${data.status}`);
    if (data.paidAt) text(`Paid on: ${fmtDate(data.paidAt)}`);
    y -= 16;

    // ── Footer ──────────────────────────────────────────────────────────
    const footer =
      data.receiptFooter ?? 'This is a computer-generated salary slip and does not require a signature.';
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
   * Store a generated payslip PDF under UPLOADS_DIR/payslips/ and return
   * the FileObject id. The storageKey uses the payslip id (not the slip
   * number) so two environments sharing one uploads directory can never
   * collide on a filename (Module 4 lesson).
   */
  async store(payslipId: string, slipNo: string, buffer: Buffer, actorId: string): Promise<string> {
    const dir = path.join(this.uploadsDir, 'payslips');
    await fs.mkdir(dir, { recursive: true });
    const storageKey = `payslips/${payslipId}.pdf`;
    await fs.writeFile(path.join(this.uploadsDir, storageKey), buffer);
    const file = await this.prisma.fileObject.create({
      data: {
        storageKey,
        originalName: `${slipNo}.pdf`,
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
      this.logger.warn(`Payslip file missing on disk: ${storageKey} (${String(error)})`);
      return null;
    }
  }
}
