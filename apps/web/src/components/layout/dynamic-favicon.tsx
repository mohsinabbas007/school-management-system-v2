'use client';

import { useEffect } from 'react';
import { useSchoolLogo } from '@/lib/settings-context';

const DEFAULT_ICON = '/favicon.svg';

/**
 * Dynamic favicon (Phase 8): the browser tab shows the school logo
 * whenever one is uploaded, and the GraduationCap default otherwise.
 *
 * The logo URL is cross-origin (API origin), but the logo route sets
 * `Cross-Origin-Resource-Policy: cross-origin` since Phase 5, so the
 * browser is allowed to fetch it as a favicon. The link is updated
 * whenever the logo URL changes (fresh upload, logo removal).
 */
export function DynamicFavicon() {
  const logoUrl = useSchoolLogo();

  useEffect(() => {
    const href = logoUrl ?? DEFAULT_ICON;
    const apply = () => {
      // Next.js re-inserts the metadata <link rel="icon"> on client-side
      // navigation, which would silently revert the tab icon to the
      // default — so re-apply the logo href whenever the head changes.
      for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="icon"]')) {
        if (link.getAttribute('href') !== href) link.setAttribute('href', href);
      }
      if (!document.querySelector('link[rel="icon"]')) {
        const link = document.createElement('link');
        link.rel = 'icon';
        link.href = href;
        document.head.appendChild(link);
      }
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, attributes: true, subtree: true });
    return () => observer.disconnect();
  }, [logoUrl]);

  return null;
}
