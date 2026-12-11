'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { Button, buttonClasses } from '../brand';

// "Export to Excel": downloads the list on screen (the list chosen at the top, with the search and filters in use)
// from /payments/export. The dialog says what the file will hold before anything is downloaded.

interface Props {
  /** The export address for the list on screen. */
  href: string;
  /** The list: "All payments", "Assessment payments", "Package payments". */
  list: string;
  /** The search and filters in use, in words (empty = everything in the list). */
  cuts: string[];
  /** How many payments the file will hold. */
  count: number;
}

export function ExportDialog({ href, list, cuts, count }: Props) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const download = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    download.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };

  return (
    <>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={(e) => {
          opener.current = e.currentTarget;
          setOpen(true);
        }}
      >
        <Download size={16} strokeWidth={2} aria-hidden />
        Export to Excel
      </Button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-night/40" onClick={close} />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-title"
            className="relative max-h-full w-full max-w-120 overflow-y-auto rounded-card bg-white p-5 shadow-card sm:p-6"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 id="export-title" className="font-heading text-[22px] font-semibold text-teal">
                  Export to Excel
                </h2>
                <p className="mt-1 text-[14px] text-ink-muted">The file holds the list on your screen, one row per payment.</p>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-mist hover:text-teal"
              >
                <X size={20} strokeWidth={2} aria-hidden />
              </button>
            </div>

            <dl className="divide-y divide-sand rounded-card border border-sand px-4 text-[14px]">
              <div className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-ink-muted">List</dt>
                <dd className="text-right font-semibold text-ink">{list}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-ink-muted">Filters</dt>
                <dd className="text-right text-ink">{cuts.length ? cuts.join(' · ') : 'None: every payment in the list'}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="shrink-0 text-ink-muted">Rows</dt>
                <dd className="text-right text-ink">{count}</dd>
              </div>
            </dl>
            <p className="mt-3 text-[13px] text-ink-muted">For another list, close this, change the list or the filters, and export again.</p>

            <p className="mt-4 rounded-input border border-sand bg-cream p-3 text-[13px] text-ink-soft">
              The file holds names and phone numbers. Keep it inside the team and delete it when the work is done.
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              {/* A plain link: the browser downloads the file and the page stays as it is. */}
              <a ref={download} href={href} download onClick={() => setTimeout(close, 0)} className={buttonClasses()}>
                <Download size={18} strokeWidth={2} aria-hidden />
                Download Excel
              </a>
              <Button type="button" variant="ghost" onClick={close}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
