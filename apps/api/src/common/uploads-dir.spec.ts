/**
 * Unit tests for the uploads-dir resolver (Phase 2).
 *
 * A relative UPLOADS_DIR must resolve against the API package directory
 * (apps/api), never the process working directory — the API starts from
 * the repo root on Render while the seed runs with cwd apps/api.
 */
import * as path from 'node:path';
import { resolveUploadsDir } from './uploads-dir';

describe('resolveUploadsDir', () => {
  it('resolves a relative dir against the API package directory', () => {
    const resolved = resolveUploadsDir('uploads');
    expect(path.isAbsolute(resolved)).toBe(true);
    expect(resolved).toBe(path.resolve(__dirname, '..', '..', 'uploads'));
    expect(resolved.endsWith(path.join('apps', 'api', 'uploads'))).toBe(true);
  });

  it('resolves a relative nested dir the same way', () => {
    expect(resolveUploadsDir('data/files')).toBe(
      path.resolve(__dirname, '..', '..', 'data', 'files'),
    );
  });

  it('uses an absolute dir as-is', () => {
    expect(resolveUploadsDir('/var/data/uploads')).toBe('/var/data/uploads');
  });
});
