import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/**
 * Name of the seeded school-logo asset in `prisma/seed-assets/`.
 * The seed writes it under a storageKey ending in `-school-logo.png`
 * (see `seedSchoolLogo` in `prisma/seed.ts`).
 */
export const SEEDED_LOGO_ASSET_NAME = 'qaid-e-azam-model-school-logo.png';

/**
 * Phase 3.1 — is this FileObject the seeded school logo?
 *
 * The seeded logo is identified by its original file name OR by its
 * storageKey suffix. Both signals matter: the originalName can be
 * changed by a later re-seed or rename, and the storageKey is what the
 * seed actually generates (`branding/<uuid>-school-logo.png`). A
 * custom-uploaded logo matches neither, so a missing custom logo is
 * never silently replaced by the seed asset — it keeps its 404 and the
 * UI falls back to the GraduationCap mark.
 */
export function isSeededLogoFile(file: { originalName: string; storageKey: string }): boolean {
  return (
    file.originalName === SEEDED_LOGO_ASSET_NAME || file.storageKey.endsWith('-school-logo.png')
  );
}

/**
 * Heal a seeded file that the database still references but the disk lost.
 *
 * Render's free tier keeps the PostgreSQL database across deploys but wipes
 * the API disk, and the seed runs on every API start. A seeded FileObject
 * (school logo, expense receipt, syllabus attachment) therefore survives
 * while its bytes do not — downloads then 404 and the logo renders as a
 * broken image. This helper re-writes the bytes to the *same* storageKey
 * the record already points at, so no database change is needed.
 *
 * The `regenerate` callback is only invoked when the file is actually
 * missing, so a healthy disk never pays to rebuild the file. Returns
 * 'present' when nothing had to be done, 'restored' when the file was
 * re-written.
 */
export async function ensureSeedFileOnDisk(
  uploadsDir: string,
  storageKey: string,
  regenerate: () => Promise<Buffer>,
): Promise<'present' | 'restored'> {
  const filePath = path.join(uploadsDir, storageKey);
  try {
    await fs.access(filePath);
    return 'present';
  } catch {
    // Missing on disk — restore it below.
  }
  const bytes = await regenerate();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, bytes);
  return 'restored';
}
