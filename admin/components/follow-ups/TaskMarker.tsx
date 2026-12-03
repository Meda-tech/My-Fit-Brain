'use client';

import { useEffect, useRef } from 'react';
import { ArrowLeft } from 'lucide-react';
import { cn } from '../brand';

// Marks the task the PC opened inside the journey, and scrolls the panel to it when it opens, so a late task far
// down the journey (e.g. 5. Package call) is in view at once.
export function TaskMarker({ late }: { late: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'center' });
  }, []);
  return (
    <span
      ref={ref}
      className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold', late ? 'bg-coral-deep text-white' : 'bg-mist text-teal')}
    >
      <ArrowLeft size={13} strokeWidth={2.5} aria-hidden />
      {late ? 'The late task' : 'This task'}
    </span>
  );
}
