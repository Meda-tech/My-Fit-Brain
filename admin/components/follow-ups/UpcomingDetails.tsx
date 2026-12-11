'use client';

import { useState } from 'react';

// The collapsed "Upcoming tasks" of one person. It starts open when the page was loaded with one of its tasks open
// (`startOpen`); after that only the person looking at it opens or closes it, so the minute-by-minute refresh of the
// page never folds it under them.
export function UpcomingDetails({ startOpen, className, children }: { startOpen: boolean; className?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <details className={className} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      {children}
    </details>
  );
}
