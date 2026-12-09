'use client';

import { useEffect, useState } from 'react';
import { UserRound } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Profile photo (Phase 2 Step 5). `loadPhoto` fetches the image as a blob
 * (the download route is permission-checked, so a plain <img src> cannot
 * carry the token). While there is no photo — or it fails to load — an
 * initials tile is shown instead. The image is displayed scaled with CSS;
 * no server-side thumbnail exists.
 */
export function ProfilePhoto({
  loadPhoto,
  hasPhoto,
  initials,
  alt,
  size = 'lg',
}: {
  loadPhoto: () => Promise<{ blob: Blob }>;
  hasPhoto: boolean;
  initials: string;
  alt: string;
  size?: 'md' | 'lg';
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    if (!hasPhoto) {
      setUrl(null);
      return;
    }
    loadPhoto()
      .then((file) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(file.blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (alive) setUrl(null);
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [hasPhoto, loadPhoto]);

  const sizeClass = size === 'lg' ? 'size-32 text-3xl' : 'size-20 text-xl';

  if (!url) {
    return (
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-full bg-accent/15 font-bold text-accent',
          sizeClass,
        )}
        aria-label={alt}
        role="img"
      >
        {initials ? initials : <UserRound className="size-1/2" />}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={alt}
      className={cn('shrink-0 rounded-full border object-cover', sizeClass)}
    />
  );
}
