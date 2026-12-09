import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { resolveUploadsDir } from '../../common/uploads-dir';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type { DocumentType, PublicStudentDocument } from '@sms/shared';
import { StudentsService, toPublicDocument } from './students.service';

/** MIME types accepted for student documents. */
export const ALLOWED_DOCUMENT_MIME_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'text/plain': '.txt',
};

export interface UploadedDocument {
  document: PublicStudentDocument;
  filePath: string;
}

export interface DownloadableFile {
  filePath: string;
  /** In-memory bytes (Phase 4 — school logo stored in the database). When set, the controller sends these instead of streaming filePath. */
  bytes?: Buffer;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Student documents (architecture §6, §11): metadata + a file stored on
 * local disk under UPLOADS_DIR in Module 2 (S3 comes later). Files are
 * never served directly — downloads go through a permission-checked API
 * route. A document row can exist before its file arrives (fileId null).
 */
@Injectable()
export class DocumentsService {
  private readonly uploadsDir: string;
  private readonly maxFileBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly students: StudentsService,
    config: ConfigService,
  ) {
    this.uploadsDir = resolveUploadsDir(config.get<string>('UPLOADS_DIR', 'uploads'));
    const maxMb = config.get<number>('UPLOADS_MAX_FILE_MB', 10);
    this.maxFileBytes = maxMb * 1024 * 1024;
  }

  private assertCanWrite(actor: AuthenticatedUser): void {
    if (actor.role !== 'SUPER_ADMIN' && actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only Super Admin and Admin manage student documents');
    }
  }

  private validateFile(file: Express.Multer.File): void {
    if (!file) throw new BadRequestException('No file was uploaded');
    if (file.size > this.maxFileBytes) {
      throw new BadRequestException(
        `File is too large (max ${this.maxFileBytes / (1024 * 1024)} MB)`,
      );
    }
    if (!ALLOWED_DOCUMENT_MIME_TYPES[file.mimetype]) {
      throw new BadRequestException(`File type ${file.mimetype} is not allowed`);
    }
  }

  private documentWhere(studentId: string, documentId: string) {
    // StudentDocument has no deletedAt (see the schema comment: verified
    // documents are never deleted, only superseded) — deletion removes the
    // row entirely, see delete() below.
    return { id: documentId, studentId };
  }

  async listDocuments(actor: AuthenticatedUser, studentId: string): Promise<PublicStudentDocument[]> {
    await this.students.assertCanReadStudent(actor, studentId);
    // Teachers and Accountants never see documents (permission matrix §11).
    if (actor.role === 'TEACHER' || actor.role === 'ACCOUNTANT') return [];
    const rows = await this.prisma.studentDocument.findMany({
      where: { studentId },
      include: { file: true, verifiedBy: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(toPublicDocument);
  }

  async upload(
    actor: AuthenticatedUser,
    studentId: string,
    type: DocumentType,
    file: Express.Multer.File,
  ): Promise<PublicStudentDocument> {
    this.assertCanWrite(actor);
    this.validateFile(file);
    const student = await this.prisma.student.findFirst({ where: { id: studentId, deletedAt: null } });
    if (!student) throw new NotFoundException('Student not found');

    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storageKey = `students/${studentId}/${randomUUID()}-${safeName}`;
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
        return tx.studentDocument.create({
          data: {
            studentId,
            fileId: fileObject.id,
            type,
            createdById: actor.id,
          },
          include: { file: true, verifiedBy: true },
        });
      });
      await this.audit.write({
        actorId: actor.id,
        action: 'DOCUMENT_UPLOADED',
        entityType: 'StudentDocument',
        entityId: created.id,
        after: { studentId, type, fileName: file.originalname, sizeBytes: file.size },
      });
      return toPublicDocument(created);
    } catch (err) {
      // Roll back the file if the database write failed.
      await fs.unlink(filePath).catch(() => undefined);
      throw err;
    }
  }

  async download(
    actor: AuthenticatedUser,
    studentId: string,
    documentId: string,
  ): Promise<DownloadableFile> {
    await this.students.assertCanReadStudent(actor, studentId);
    // Teachers and Accountants never see documents (permission matrix §11).
    if (actor.role === 'TEACHER' || actor.role === 'ACCOUNTANT') {
      throw new NotFoundException('Document not found');
    }
    const doc = await this.prisma.studentDocument.findFirst({
      where: this.documentWhere(studentId, documentId),
      include: { file: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    if (!doc.file) throw new BadRequestException('This document has no file attached yet');
    const filePath = path.join(this.uploadsDir, doc.file.storageKey);
    await fs.access(filePath).catch(() => {
      throw new NotFoundException('The stored file is missing');
    });
    return {
      filePath,
      fileName: doc.file.originalName,
      mimeType: doc.file.mimeType,
      sizeBytes: doc.file.sizeBytes,
    };
  }

  async verify(
    actor: AuthenticatedUser,
    studentId: string,
    documentId: string,
  ): Promise<PublicStudentDocument> {
    this.assertCanWrite(actor);
    const doc = await this.prisma.studentDocument.findFirst({
      where: this.documentWhere(studentId, documentId),
      include: { file: true, verifiedBy: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    const updated = await this.prisma.studentDocument.update({
      where: { id: documentId },
      data: { verifiedAt: new Date(), verifiedById: actor.id },
      include: { file: true, verifiedBy: true },
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'DOCUMENT_VERIFIED',
      entityType: 'StudentDocument',
      entityId: documentId,
      after: { studentId, type: doc.type, verifiedById: actor.id },
    });
    return toPublicDocument(updated);
  }

  /**
   * Delete a document. Verified documents are never deleted (schema
   * comment) — they are superseded by uploading a newer one. An
   * unverified document can be removed: the document row, its FileObject
   * row and the file on disk are all deleted, and the removal is audit
   * logged. StudentDocument has no deletedAt column, so there is no
   * soft-delete here.
   */
  async delete(actor: AuthenticatedUser, studentId: string, documentId: string): Promise<void> {
    this.assertCanWrite(actor);
    const doc = await this.prisma.studentDocument.findFirst({
      where: this.documentWhere(studentId, documentId),
      include: { file: true },
    });
    if (!doc) throw new NotFoundException('Document not found');
    if (doc.verifiedAt !== null) {
      throw new BadRequestException(
        'A verified document cannot be deleted — upload a newer document to supersede it',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.studentDocument.delete({ where: { id: documentId } });
      if (doc.fileId) {
        await tx.fileObject.delete({ where: { id: doc.fileId } });
      }
    });
    if (doc.file) {
      await fs.unlink(path.join(this.uploadsDir, doc.file.storageKey)).catch(() => undefined);
    }
    await this.audit.write({
      actorId: actor.id,
      action: 'DOCUMENT_DELETED',
      entityType: 'StudentDocument',
      entityId: documentId,
      before: { studentId, type: doc.type, fileName: doc.file?.originalName ?? null },
      after: { deleted: true },
    });
  }
}
