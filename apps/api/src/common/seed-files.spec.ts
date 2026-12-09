import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { ensureSeedFileOnDisk } from './seed-files';

describe('ensureSeedFileOnDisk', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sms-seed-files-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('restores a missing file from the regenerate callback, at the same storageKey', async () => {
    const regenerate = jest.fn(async () => Buffer.from('logo-bytes'));
    const status = await ensureSeedFileOnDisk(dir, 'branding/abc-school-logo.png', regenerate);
    expect(status).toBe('restored');
    expect(regenerate).toHaveBeenCalledTimes(1);
    await expect(fs.readFile(path.join(dir, 'branding/abc-school-logo.png'), 'utf8')).resolves.toBe(
      'logo-bytes',
    );
  });

  it('leaves a present file alone and never calls regenerate', async () => {
    await fs.mkdir(path.join(dir, 'expenses'), { recursive: true });
    await fs.writeFile(path.join(dir, 'expenses/receipt.pdf'), 'original');
    const regenerate = jest.fn(async () => Buffer.from('rebuilt'));
    const status = await ensureSeedFileOnDisk(dir, 'expenses/receipt.pdf', regenerate);
    expect(status).toBe('present');
    expect(regenerate).not.toHaveBeenCalled();
    await expect(fs.readFile(path.join(dir, 'expenses/receipt.pdf'), 'utf8')).resolves.toBe(
      'original',
    );
  });
});
