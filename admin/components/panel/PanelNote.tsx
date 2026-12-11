'use client';

import { SidePanel } from '../purchases/SidePanel';
import { Button } from '../brand';

/** The panel when its row could not be read: it changed or is not this staff member's, or (`retry`) the connection failed. */
export function PanelNote({ retry }: { retry?: () => void }) {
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
