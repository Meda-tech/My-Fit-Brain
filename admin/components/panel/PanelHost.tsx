'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { SidePanel } from '../purchases/SidePanel';
import { cn } from '../brand';
import { PanelCloseContext, PanelSlideContext, type PanelSlide } from './panel-context';
import { panelLabel } from './panel-label';
import { PanelNote } from './PanelNote';

type Loaded = { open: number; node: React.ReactNode; failed: boolean };

// The right-side panel of a list page, driven by the address (?open=<id>), so it can be reloaded or shared.
//
//   * Opening a row (PanelLink) and closing the panel change ONLY the address, in the browser. The list is not
//     loaded again: the panel's frame shows at once, and `load` (a server action that only reads) brings the
//     content of that one panel. `load` answers with a server component that reads while React renders it, so the
//     content may still be on its way when the answer arrives: the placeholder stays until it is there.
//   * Whenever the SERVER renders the page for an address that has a panel open (a reload, a link from another page,
//     and after every save, which re-renders the page), it passes that panel as `children` with the id it looked
//     for (`serverId`) and the time of the render (`stamp`). That panel is the freshest, so it is shown as it is.
//
// A panel the server found nothing for (`children` empty), or `load` answering null: "could not be opened".
export function PanelHost({
  param = 'open',
  serverId,
  stamp,
  load,
  children,
}: {
  param?: string;
  /** The id the server looked for in this render (the address parameter), or null. */
  serverId: string | null;
  /** When the server rendered the page (ms): tells one server render from the next. */
  stamp: number;
  /** Reads one panel on the server: its content (or its own "could not open" note); null for an id it refuses. */
  load: (id: string) => Promise<React.ReactNode>;
  /** The panel the server rendered for `serverId`, if it found one. */
  children?: React.ReactNode;
}) {
  const openId = useSearchParams().get(param);

  // One "open" lasts from the moment the address names a row until it names another row or none; each open gets a
  // fresh read. `left`: the server render whose panel the user has moved away from since (closed it, or opened another
  // row), so coming back to that row reads it again instead of showing the older copy.
  const [open, setOpen] = useState({ id: openId, n: 0 });
  const [left, setLeft] = useState<number | null>(null);
  if (open.id !== openId) {
    setOpen({ id: openId, n: open.n + 1 });
    if (serverId !== null && openId !== serverId) setLeft(stamp);
  }
  const fromServer = openId !== null && openId === serverId && left !== stamp;

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [tries, setTries] = useState(0);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const openN = open.n;
  useEffect(() => {
    if (openId === null || fromServer) return;
    let stale = false;
    loadRef.current(openId).then(
      (node) => {
        if (!stale) setLoaded({ open: openN, node, failed: false });
      },
      () => {
        if (!stale) setLoaded({ open: openN, node: null, failed: true });
      }
    );
    return () => {
      stale = true;
    };
  }, [openId, fromServer, openN, tries]);

  // Closing hides the panel at once (`hidden` = the open that was closed), then takes it out of the address. The
  // address alone would be late in one case: while a save is still bringing the fresh page, the router holds every
  // address change back until that page is there.
  const [hidden, setHidden] = useState<number | null>(null);
  const close = useCallback(() => {
    setHidden(openN);
    const url = new URL(window.location.href);
    url.searchParams.delete(param);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, [param, openN]);

  // The slide of this open (see PanelSlide): when it began, and whether the panel is already on its way out.
  const slideRef = useRef<{ open: number; at: number; leaving: boolean } | null>(null);
  const slide = useMemo<PanelSlide>(
    () => ({
      elapsed: () => {
        const now = performance.now();
        if (slideRef.current?.open !== openN) slideRef.current = { open: openN, at: now, leaving: false };
        return now - slideRef.current.at;
      },
      leave: () => {
        if (slideRef.current?.open === openN) slideRef.current.leaving = true;
      },
      leaving: () => slideRef.current?.open === openN && slideRef.current.leaving,
    }),
    [openN]
  );

  if (openId === null || hidden === open.n) return null;

  const mine = !fromServer && loaded !== null && loaded.open === open.n ? loaded : null;
  const waiting = (
    <SidePanel title={panelLabel(openId) ?? <span className="block h-6 w-44 rounded-full bg-sand/70 motion-safe:animate-pulse" />}>
      <PanelSkeleton />
    </SidePanel>
  );
  // The panel's content; undefined while it is still being asked for.
  let content: React.ReactNode | undefined;
  if (fromServer) content = children || <PanelNote />;
  else if (mine?.failed) content = <PanelNote retry={() => setTries((t) => t + 1)} />;
  else if (mine) content = mine.node || <PanelNote />;
  return (
    <PanelCloseContext.Provider value={close}>
      <PanelSlideContext.Provider value={slide}>
        {/* The panel loaded here and the one the server renders after a save sit in the same place, so React updates
            the open panel where it is (its scroll position stays) instead of building it again. */}
        {content === undefined ? waiting : <Suspense fallback={waiting}>{content}</Suspense>}
      </PanelSlideContext.Provider>
    </PanelCloseContext.Provider>
  );
}

const BAR = 'rounded-full bg-sand/70';

/** Grey placeholders in the shape of a panel, while its content loads. */
function PanelSkeleton() {
  return (
    <div role="status" aria-label="Loading" className="grid gap-5 motion-safe:animate-pulse">
      <div className="grid gap-2.5">
        <div className={cn(BAR, 'h-5 w-40')} />
        <div className={cn(BAR, 'h-4 w-64 max-w-full')} />
        <div className={cn(BAR, 'h-4 w-44')} />
      </div>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rounded-card border border-sand p-4">
          <div className={cn(BAR, 'h-4 w-36')} />
          <div className={cn(BAR, 'mt-3 h-3 w-full')} />
          <div className={cn(BAR, 'mt-2 h-3 w-2/3')} />
        </div>
      ))}
    </div>
  );
}
