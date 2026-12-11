'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { SidePanel } from '../purchases/SidePanel';
import { Button, cn } from '../brand';
import { PanelCloseContext } from './panel-context';
import { panelLabel } from './panel-label';

type Loaded = { open: number; node: React.ReactNode; failed: boolean };

// The right-side panel of a list page, driven by the address (?open=<id>), so it can be reloaded or shared.
//
//   * Opening a row (PanelLink) and closing the panel change ONLY the address, in the browser. The list is not
//     loaded again: the panel's frame shows at once, and `load` (a server action that only reads) brings the
//     content of that one panel.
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
  /** Reads one panel on the server: its content, or null when it does not exist or is not this staff member's. */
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

  if (openId === null || hidden === open.n) return null;

  const mine = !fromServer && loaded !== null && loaded.open === open.n ? loaded : null;
  let body: React.ReactNode;
  if (fromServer) body = children || <PanelNote />;
  else if (mine?.failed) body = <PanelNote retry={() => setTries((t) => t + 1)} />;
  else if (mine) body = mine.node || <PanelNote />;
  else {
    body = (
      <SidePanel title={panelLabel(openId) ?? <span className="block h-6 w-44 rounded-full bg-sand/70 motion-safe:animate-pulse" />}>
        <PanelSkeleton />
      </SidePanel>
    );
  }
  return <PanelCloseContext.Provider value={close}>{body}</PanelCloseContext.Provider>;
}

/** The panel when its row could not be read (it changed, or the connection failed). */
function PanelNote({ retry }: { retry?: () => void }) {
  return (
    <SidePanel title="Could not open">
      <p className="m-0 text-[15px] text-ink-soft">
        {retry ? 'This could not be loaded. Please check your connection and try again.' : 'This row could not be opened. It may have changed. Please close this and open it again from the list.'}
      </p>
      {retry && (
        <Button type="button" variant="secondary" className="mt-4" onClick={retry}>
          Try again
        </Button>
      )}
    </SidePanel>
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
