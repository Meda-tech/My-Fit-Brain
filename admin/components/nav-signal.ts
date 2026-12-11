'use client';

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';

// The admin shell shows that the next page is on its way from the moment of the click (AdminShellClient). It sees
// clicks on links by itself; a page change started from code (a filter's dropdown) tells it with this event.
export const NAVIGATE_EVENT = 'mfb:navigate';

/** Goes to another address of the app (a filter), and lets the shell show its loading state at once. */
export function useGo(): (href: string) => void {
  const router = useRouter();
  return useCallback(
    (href: string) => {
      window.dispatchEvent(new CustomEvent<string>(NAVIGATE_EVENT, { detail: href }));
      router.push(href, { scroll: false });
    },
    [router]
  );
}
