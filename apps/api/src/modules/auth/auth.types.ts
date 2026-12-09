import type { Role } from '@sms/shared';

/** User identity attached to the request by JwtAuthGuard. */
export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
  firstName: string;
  lastName: string;
}

/** Request context captured for audit and token forensics. */
export interface RequestContext {
  ip?: string;
  userAgent?: string;
}

/** What the client needs after a successful login / refresh. */
export interface AuthResult {
  accessToken: string;
  expiresIn: number;
  user: {
    id: string;
    email: string;
    role: Role;
    firstName: string;
    lastName: string;
    mustChangePassword: boolean;
  };
}
