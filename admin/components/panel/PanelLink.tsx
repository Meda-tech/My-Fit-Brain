'use client';

import { useSearchParams } from 'next/navigation';
import { cn } from '../brand';
import { rememberPanelLabel } from './panel-label';

type AnchorProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick' | 'aria-current'>;

// A list row's link that opens the right-side panel of that row. A plain click changes only the address (?open=<id>),
// with no page reload from the server: PanelHost sees the new address, shows the panel at once and loads only that
// panel. It is a real link to the same address, so Ctrl / middle click, "open in new tab" and a reload still work.
// While its panel is open the link carries aria-current="true": the row uses that for its highlight
// (activeClassName here, or has-[a[aria-current=true]]:… on the row).
export function PanelLink({
  href,
  id,
  param = 'open',
  label,
  className,
  activeClassName,
  children,
  ...rest
}: AnchorProps & {
  /** The address with this row open. */
  href: string;
  /** The row's id: the value of the address parameter. */
  id: string;
  param?: string;
  /** Shown as the panel's title while it loads (the client's name). */
  label?: string;
  activeClassName?: string;
}) {
  const current = useSearchParams().get(param) === id;
  return (
    <a
      {...rest}
      href={href}
      data-panel-link=""
      aria-current={current ? 'true' : undefined}
      className={cn(className, current && activeClassName)}
      onClick={(e) => {
        // New tab / new window clicks are left to the browser.
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (current) return;
        rememberPanelLabel(id, label);
        window.history.pushState(null, '', href);
      }}
    >
      {children}
    </a>
  );
}
