'use client';

import { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { useSchoolLogo } from '@/lib/settings-context';

/**
 * School logo with a graceful fallback (Phase 3).
 *
 * The logo URL is public branding, but the file can be missing on disk —
 * Render wipes the API disk on redeploy while the database survives, so
 * GET /settings/logo can 404 even though the settings say a logo exists.
 * Without an onError handler the browser renders a broken-image box in
 * the sidebar, login page and print headers (that is what Mohsin saw).
 * This component swaps to the GraduationCap mark instead, and retries the
 * image whenever the logo URL changes (e.g. after a fresh upload).
 */
export function SchoolLogo({
  imgClassName,
  fallbackWrapperClassName,
  iconClassName,
}: {
  /** Classes for the <img> when the logo loads. */
  imgClassName: string;
  /** Optional wrapper for the fallback mark (sidebar / login card). Omit it to render the icon bare (print header). */
  fallbackWrapperClassName?: string;
  /** Classes for the GraduationCap fallback icon. */
  iconClassName: string;
}) {
  const logoUrl = useSchoolLogo();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  if (!logoUrl || failed) {
    const icon = <GraduationCap className={iconClassName} aria-hidden="true" />;
    if (fallbackWrapperClassName) {
      return (
        <span className={fallbackWrapperClassName} aria-hidden="true">
          {icon}
        </span>
      );
    }
    return icon;
  }
  return <img src={logoUrl} alt="School logo" onError={() => setFailed(true)} className={imgClassName} />;
}
