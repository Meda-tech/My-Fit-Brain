'use client';

import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { PanelCloseContext, PanelSlideContext } from '../panel/panel-context';

// Right-side panel opened by the address (?open=…), so it can be reloaded or shared. Esc, the close
// button or the backdrop closes it. Inside a PanelHost that changes only the address, in the browser (no trip to
// the server); elsewhere it goes back to the list address (`closeHref`).
//
// It slides in from the right and out again while the backdrop fades, like the side sheet of Payments (200 ms).
// Nothing moves for someone who asked their device for less motion.

const SLIDE_MS = 200;
const EASE = 'cubic-bezier(0, 0, 0.2, 1)'; // Tailwind's ease-out, as the Payments sheet

const lessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const never = () => () => {};

export function SidePanel({ title, closeHref, children }: { title: React.ReactNode; closeHref?: string; children: React.ReactNode }) {
  const router = useRouter();
  const frameRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(false);
  const hostClose = useContext(PanelCloseContext);
  const slide = useContext(PanelSlideContext);

  // False only while the browser takes over a panel the server already drew (a reload of an address with a panel):
  // that panel is on screen from the first paint, so it does not slide in.
  const madeHere = useSyncExternalStore(never, () => true, () => false);
  const [slideIn] = useState(madeHere);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!frame || !panel || !backdrop) return;
    if (slide?.leaving()) {
      // The content arrived while the placeholder panel was sliding out: stay out of sight until the host closes.
      frame.style.visibility = 'hidden';
      return;
    }
    if (!slideIn || lessMotion() || typeof panel.animate !== 'function') return;
    // Inside a host the loaded panel takes the place of the placeholder panel: it carries on the same slide.
    const elapsed = slide ? slide.elapsed() : 0;
    if (elapsed >= SLIDE_MS) return;
    const timing = { duration: SLIDE_MS, easing: EASE };
    const moves = [
      panel.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], timing),
      backdrop.animate([{ opacity: 0 }, { opacity: 1 }], timing),
    ];
    for (const m of moves) m.currentTime = elapsed;
    return () => moves.forEach((m) => m.cancel());
  }, [slideIn, slide]);

  const leave = useCallback(() => {
    if (hostClose) hostClose();
    else if (closeHref) router.replace(closeHref, { scroll: false });
    else router.back();
  }, [hostClose, router, closeHref]);

  const close = useCallback(() => {
    if (closing.current) return;
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (!panel || !backdrop || lessMotion() || typeof panel.animate !== 'function') {
      leave();
      return;
    }
    // Slide out first, then close. The panel stays out of sight (and lets clicks through) until it is taken away.
    closing.current = true;
    slide?.leave();
    if (frameRef.current) frameRef.current.style.pointerEvents = 'none';
    const timing = { duration: SLIDE_MS, easing: EASE, fill: 'forwards' as const };
    backdrop.animate([{ opacity: 0 }], timing);
    panel.animate([{ transform: 'translateX(100%)' }], timing).finished.then(leave, leave);
  }, [leave, slide]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [close]);

  return (
    <div ref={frameRef} className="fixed inset-0 z-50 overflow-hidden">
      <div ref={backdropRef} onClick={close} className="absolute inset-0 bg-night/40" aria-hidden />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="side-panel-title"
        className="absolute inset-y-0 right-0 flex w-full max-w-120 flex-col bg-white shadow-card"
      >
        <div className="flex items-start justify-between gap-3 border-b border-sand px-5 py-4">
          <h2 id="side-panel-title" className="m-0 min-w-0 text-[20px] font-semibold leading-7 text-teal">
            {title}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            aria-label="Close"
            className="-mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-mist hover:text-teal"
          >
            <X size={20} strokeWidth={2} aria-hidden />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
      </aside>
    </div>
  );
}
