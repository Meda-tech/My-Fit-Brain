'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { cn } from '../brand';

// The side sheet of the Payments page and its pieces, shared by the payment details (assessment and package) and the
// filters. Slides in from the right, full width on phones; Esc, the close button or the backdrop closes it. Focus
// moves to the close button when it opens (the opener gets it back from whoever opened the sheet).

export function SideSheet({
  open,
  onClose,
  labelledBy,
  children,
}: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  children: React.ReactNode;
}) {
  const sheet = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    sheet.current?.querySelector<HTMLElement>('[data-sheet-close]')?.focus();
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  return (
    <div className={cn('fixed inset-0 z-50', open ? '' : 'pointer-events-none')} aria-hidden={!open}>
      <div onClick={onClose} className={cn('absolute inset-0 bg-night/40 transition-opacity duration-200', open ? 'opacity-100' : 'opacity-0')} />
      <aside
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        className={cn(
          'absolute inset-y-0 right-0 flex w-full max-w-120 flex-col bg-white shadow-card transition-transform duration-200 ease-out',
          open ? 'translate-x-0' : 'translate-x-full'
        )}
      >
        {children}
      </aside>
    </div>
  );
}

/** The top of a sheet: a small caption, the title, anything under it, and the close button. */
export function SheetHeader({
  caption,
  title,
  titleId,
  onClose,
  children,
}: {
  caption?: string;
  title: React.ReactNode;
  titleId: string;
  onClose: () => void;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex items-start justify-between gap-3 border-b border-sand px-5 py-4 sm:px-6">
      <div className="min-w-0">
        {caption && <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-muted">{caption}</p>}
        <h2 id={titleId} className={cn('font-heading text-[26px] font-semibold leading-tight text-ink', caption && 'mt-1')}>
          {title}
        </h2>
        {children}
      </div>
      <button
        data-sheet-close
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-mist hover:text-teal"
      >
        <X size={20} strokeWidth={2} aria-hidden />
      </button>
    </header>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-muted">{title}</h3>
      <dl className="divide-y divide-sand rounded-card border border-sand px-4">{children}</dl>
    </section>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-[13px] text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-right text-[14px] text-ink wrap-break-word">{children}</dd>
    </div>
  );
}

export function CopyText({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the value stays selectable.
    }
  };
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="select-all break-all font-mono text-[12px] text-ink-soft">{value}</span>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? 'Copied' : `Copy ${value}`}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-teal hover:bg-mist"
      >
        {copied ? <Check size={15} strokeWidth={2} aria-hidden /> : <Copy size={15} strokeWidth={2} aria-hidden />}
      </button>
    </span>
  );
}
