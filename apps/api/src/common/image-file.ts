import { BadRequestException } from '@nestjs/common';

/**
 * Profile-photo uploads (Phase 2 Step 5): student and teacher photos share
 * one rule — JPG or PNG only, max 2 MB, no server-side resizing (the UI
 * displays the image scaled with CSS). Pure validation, unit-tested
 * without HTTP.
 */
export const ALLOWED_IMAGE_MIME_TYPES: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
};
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function validateImageFile(
  file: { mimetype: string; size: number } | undefined,
  label: string,
): void {
  if (!file) throw new BadRequestException('No file was uploaded');
  if (file.size > MAX_IMAGE_BYTES) {
    throw new BadRequestException(`${label} is too large (max 2 MB)`);
  }
  if (!ALLOWED_IMAGE_MIME_TYPES[file.mimetype]) {
    throw new BadRequestException(`${label} must be a JPG or PNG image`);
  }
}
