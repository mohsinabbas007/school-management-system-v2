import * as path from 'node:path';

/**
 * Resolve UPLOADS_DIR to an absolute path (Phase 2).
 *
 * A relative UPLOADS_DIR is relative to the API package directory
 * (`apps/api`), never to the process working directory. The API is
 * started from the repo root on Render (`node apps/api/dist/main.js`)
 * while the seed runs with cwd `apps/api`, so a cwd-relative path made
 * seed-written files (school logo, seed receipt PDF) invisible to the
 * API even though their database rows existed. An absolute
 * UPLOADS_DIR is used as-is.
 *
 * This file lives in `apps/api/src/common` (source) or
 * `apps/api/dist/common` (compiled) — two levels up is the API package
 * directory in both cases.
 */
export function resolveUploadsDir(uploadsDir: string): string {
  if (path.isAbsolute(uploadsDir)) return uploadsDir;
  return path.resolve(__dirname, '..', '..', uploadsDir);
}
