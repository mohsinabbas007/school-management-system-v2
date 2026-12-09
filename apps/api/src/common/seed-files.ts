import * as fs from 'node:fs/promises';
import * as path from 'node:path';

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
