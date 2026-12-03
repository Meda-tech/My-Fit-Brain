'use client';

import { useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { cn } from '../brand';

// Team follow-ups is a screen that stays open all day: it reads the tasks again every minute while the tab is in
// view, and at once when the tab comes back into view. `at` is the time of the data on screen, in words.
export function AutoRefresh({ at, seconds = 60 }: { at: string; seconds?: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') start(() => router.refresh());
    };
    const id = window.setInterval(refresh, seconds * 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [router, seconds]);

  return (
    <button
      type="button"
      onClick={() => start(() => router.refresh())}
      aria-label={`Updated ${at}. Refresh now`}
      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-sand bg-white px-4 text-[14px] font-medium text-ink-soft hover:bg-mist hover:text-teal"
    >
      <RefreshCw size={15} strokeWidth={2} aria-hidden className={cn('text-teal', pending && 'motion-safe:animate-spin')} />
      <span>
        Updated <span className="whitespace-nowrap font-semibold text-ink">{at}</span>
      </span>
    </button>
  );
}
