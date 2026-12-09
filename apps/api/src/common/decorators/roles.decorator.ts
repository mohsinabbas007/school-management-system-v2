import { SetMetadata } from '@nestjs/common';
import type { Role } from '@sms/shared';

export const ROLES_KEY = 'roles';

/**
 * Restrict an endpoint to one or more roles. Enforced server-side by
 * RolesGuard on every request — the front end only mirrors it.
 *
 * @example @Roles('SUPER_ADMIN', 'ADMIN')
 */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
