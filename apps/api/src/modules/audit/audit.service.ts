import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface AuditEntry {
  actorId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
  reason?: string | null;
  ipAddress?: string | null;
}

/** One audit-log row as returned to the dashboard activity feed. */
export interface RecentAuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  createdAt: Date;
}

/**
 * Append-only audit log (architecture §10). There is intentionally no
 * update or delete path. A failed audit write is logged, never allowed to
 * fail the business request it describes.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async write(entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          actorId: entry.actorId ?? null,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId ?? null,
          before: entry.before ?? undefined,
          after: entry.after ?? undefined,
          reason: entry.reason ?? null,
          ipAddress: entry.ipAddress ?? null,
        },
      });
    } catch (error) {
      this.logger.error(`Audit write failed for ${entry.action}: ${String(error)}`);
    }
  }

  /**
   * Most recent audit entries for the dashboard activity feed (Module 11).
   * The feed is read-only by design — this is the only read path, and the
   * caller scopes it: admins see everything, the accountant sees fee
   * entries only (architecture §12: "R - fee entries only"), and any other
   * role sees only entries they themselves made. System entries (no actor)
   * are only shown to admins.
   */
  async listRecent(opts: {
    limit: number;
    actorId?: string | null;
    entityTypes?: string[];
  }): Promise<RecentAuditEntry[]> {
    const rows = await this.prisma.auditLog.findMany({
      where: {
        ...(opts.actorId !== undefined ? { actorId: opts.actorId } : {}),
        ...(opts.entityTypes ? { entityType: { in: opts.entityTypes } } : {}),
      },
      include: { actor: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: 'desc' },
      take: opts.limit,
    });
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      actorName: r.actor ? `${r.actor.firstName} ${r.actor.lastName}` : null,
      createdAt: r.createdAt,
    }));
  }
}
