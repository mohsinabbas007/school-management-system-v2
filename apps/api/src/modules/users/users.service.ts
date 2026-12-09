import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Algorithm, hash } from '@node-rs/argon2';
import type { Prisma, Role, User } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RefreshTokenService } from '../auth/refresh-token.service';
import type { AuthenticatedUser } from '../auth/auth.types';
import type { CreateUserDto, UpdateUserDto, UserQueryDto } from './dto/users.dto';

/** Fields safe to return to any caller (never a password hash). */
export const publicUserSelect = {
  id: true,
  email: true,
  phone: true,
  role: true,
  firstName: true,
  lastName: true,
  isActive: true,
  mustChangePassword: true,
  lastLoginAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.UserSelect;

/** Exactly what publicUserSelect returns — kept in sync with the select above. */
export type PublicUserRow = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

/**
 * User administration (architecture §11): only Super Admin and Admin manage
 * accounts. An Admin may never touch a Super Admin account, and the last
 * Super Admin can never be deactivated. Deactivation is a status change,
 * never a delete — financial and academic history must survive.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly refreshTokens: RefreshTokenService,
  ) {}

  async create(actor: AuthenticatedUser, dto: CreateUserDto): Promise<PublicUserRow> {
    this.assertCanManageTarget(actor, dto.role, null);
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing && existing.deletedAt === null) {
      throw new ConflictException('A user with this email already exists');
    }
    const passwordHash = await hash(dto.password, { algorithm: Algorithm.Argon2id });
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        role: dto.role,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone ?? null,
        createdById: actor.id,
      },
      select: publicUserSelect,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: user.id,
      after: { email: user.email, role: user.role },
    });
    return user;
  }

  async list(query: UserQueryDto): Promise<{ data: PublicUserRow[]; meta: { total: number; page: number; pageSize: number } }> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const sortField = query.sort ?? 'createdAt';
    const order = query.order ?? 'desc';

    const where: Prisma.UserWhereInput = { deletedAt: null };
    if (query.role) where.role = query.role;
    if (typeof query.isActive === 'boolean') where.isActive = query.isActive;
    if (query.search) {
      const term = query.search.trim();
      where.OR = [
        { email: { contains: term, mode: 'insensitive' } },
        { firstName: { contains: term, mode: 'insensitive' } },
        { lastName: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        select: publicUserSelect,
        orderBy: { [sortField]: order },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { data, meta: { total, page, pageSize } };
  }

  async findById(id: string): Promise<PublicUserRow> {
    const user = await this.prisma.user.findFirst({ where: { id, deletedAt: null }, select: publicUserSelect });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateUserDto): Promise<PublicUserRow> {
    const target = await this.requireUser(id);
    this.assertCanManageTarget(actor, dto.role ?? target.role, target);

    const data: Prisma.UserUpdateInput = {};
    // Phase 4 — email is editable (the edit form never had an email
    // field, so an admin's email could never be changed from the UI).
    // Uniqueness is enforced (email is citext, so the clash check is
    // case-insensitive); changing your own email does not end the
    // session — access tokens carry the user id, not the email — and
    // the next sign-in uses the new address.
    if (dto.email !== undefined) {
      const email = dto.email.trim();
      if (email.toLowerCase() !== target.email.toLowerCase()) {
        const clash = await this.prisma.user.findFirst({
          where: { email, deletedAt: null, id: { not: id } },
        });
        if (clash) throw new ConflictException('A user with this email already exists');
        data.email = email;
      }
    }
    if (dto.firstName !== undefined) data.firstName = dto.firstName;
    if (dto.lastName !== undefined) data.lastName = dto.lastName;
    if (dto.phone !== undefined) data.phone = dto.phone;
    if (dto.role !== undefined) data.role = dto.role;
    if (dto.password !== undefined) {
      data.passwordHash = await hash(dto.password, { algorithm: Algorithm.Argon2id });
      data.mustChangePassword = true;
    }
    // isActive is applied through the dedicated activate/deactivate paths so
    // the last-Super-Admin and self-deactivation guards always run.
    const isActiveChange = dto.isActive;

    const updated = await this.prisma.user.update({ where: { id }, data, select: publicUserSelect });
    await this.audit.write({
      actorId: actor.id,
      action: 'USER_UPDATED',
      entityType: 'User',
      entityId: id,
      before: { email: target.email, role: target.role, firstName: target.firstName, lastName: target.lastName, isActive: target.isActive },
      after: { email: updated.email, role: updated.role, firstName: updated.firstName, lastName: updated.lastName, isActive: updated.isActive },
    });
    if (dto.password !== undefined) {
      await this.refreshTokens.revokeAllForUser(id);
    }
    if (isActiveChange === false) return this.deactivate(actor, id);
    if (isActiveChange === true && !target.isActive) return this.reactivate(actor, id);
    return updated;
  }

  async deactivate(actor: AuthenticatedUser, id: string): Promise<PublicUserRow> {
    const target = await this.requireUser(id);
    this.assertCanManageTarget(actor, target.role, target);
    if (actor.id === id) {
      throw new BadRequestException('You cannot deactivate your own account');
    }
    if (target.role === 'SUPER_ADMIN') {
      const otherAdmins = await this.prisma.user.count({
        where: { role: 'SUPER_ADMIN', isActive: true, deletedAt: null, id: { not: id } },
      });
      if (otherAdmins === 0) {
        throw new BadRequestException('The last Super Admin cannot be deactivated');
      }
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: { isActive: false },
      select: publicUserSelect,
    });
    // A deactivated user is logged out everywhere, immediately.
    await this.refreshTokens.revokeAllForUser(id);
    await this.audit.write({
      actorId: actor.id,
      action: 'USER_DEACTIVATED',
      entityType: 'User',
      entityId: id,
      before: { isActive: true },
      after: { isActive: false },
    });
    return updated;
  }

  async reactivate(actor: AuthenticatedUser, id: string): Promise<PublicUserRow> {
    const target = await this.requireUser(id);
    this.assertCanManageTarget(actor, target.role, target);
    const updated = await this.prisma.user.update({
      where: { id },
      data: { isActive: true },
      select: publicUserSelect,
    });
    await this.audit.write({
      actorId: actor.id,
      action: 'USER_REACTIVATED',
      entityType: 'User',
      entityId: id,
      before: { isActive: false },
      after: { isActive: true },
    });
    return updated;
  }

  private async requireUser(id: string): Promise<User> {
    const user = await this.prisma.user.findFirst({ where: { id, deletedAt: null } });
    if (!user) throw new NotFoundException('User not found');
    return user;
  }

  /**
   * Matrix rule (§11): Admins manage every role except Super Admin.
   * Only a Super Admin may create, edit or deactivate a Super Admin, and
   * nobody may change their own role.
   *
   * Phase 3: the self-role check used to sit after the Super Admin early
   * return, so a Super Admin could demote their own account to Admin and
   * lock the school out of Super Admin functions. It now runs first, and
   * it compares the *requested* role (targetRole), not the target's
   * current role — the old comparison could never fire for a self-edit.
   */
  private assertCanManageTarget(actor: AuthenticatedUser, targetRole: Role, target: User | null): void {
    if (target && target.id === actor.id && targetRole !== actor.role) {
      throw new ForbiddenException('You cannot change your own role');
    }
    if (actor.role === 'SUPER_ADMIN') return;
    if (actor.role !== 'ADMIN') {
      throw new ForbiddenException('Only Super Admin and Admin manage user accounts');
    }
    if (targetRole === 'SUPER_ADMIN' || target?.role === 'SUPER_ADMIN') {
      throw new ForbiddenException('Admins cannot manage Super Admin accounts');
    }
  }
}
