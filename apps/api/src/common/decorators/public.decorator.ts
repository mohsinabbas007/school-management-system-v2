import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'isPublic';

/** Mark a route as public (no JWT required), e.g. login / forgot-password. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
