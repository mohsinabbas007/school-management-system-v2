import { BadRequestException } from '@nestjs/common';
import { MAX_IMAGE_BYTES, validateImageFile } from './image-file';

describe('validateImageFile (Phase 2 Step 5)', () => {
  it('accepts a JPG or PNG under 2 MB', () => {
    expect(() =>
      validateImageFile({ mimetype: 'image/jpeg', size: 100_000 }, 'Photo'),
    ).not.toThrow();
    expect(() =>
      validateImageFile({ mimetype: 'image/png', size: MAX_IMAGE_BYTES }, 'Photo'),
    ).not.toThrow();
  });

  it('rejects a missing file, an oversized file and a non-image', () => {
    expect(() => validateImageFile(undefined, 'Photo')).toThrow(BadRequestException);
    expect(() =>
      validateImageFile({ mimetype: 'image/png', size: MAX_IMAGE_BYTES + 1 }, 'Photo'),
    ).toThrow('too large');
    expect(() =>
      validateImageFile({ mimetype: 'application/pdf', size: 1000 }, 'Photo'),
    ).toThrow('JPG or PNG');
    expect(() =>
      validateImageFile({ mimetype: 'image/gif', size: 1000 }, 'Photo'),
    ).toThrow('JPG or PNG');
  });
});
