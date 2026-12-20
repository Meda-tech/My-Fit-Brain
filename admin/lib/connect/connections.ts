import type { Connection } from '../services/analysis-access';

// Plain words for a connection of the analysis connector that is no longer working (the Analysis page).

const SAFETY = 'Ended for safety: a sign-in key was used twice. Connect again from the app.';

/** Why a connection is not working, or null while it is. `now` in milliseconds. */
export function endedText(c: Pick<Connection, 'live' | 'endedAt' | 'endedReason' | 'endedByName' | 'renewBy'>, now: number): string | null {
  if (c.live) return null;
  const by = c.endedByName ? ` by ${c.endedByName}` : '';
  if (c.endedAt) {
    switch (c.endedReason) {
      case 'disconnected':
        return `Disconnected${by}`;
      case 'access_off':
        return `Analysis access was switched off${by}`;
      case 'no_access':
        return 'Ended: this person could no longer use the connector (made inactive, or access removed)';
      case 'renewal_reused':
      case 'code_reused':
        return SAFETY;
      default:
        return 'Ended';
    }
  }
  if (new Date(c.renewBy).getTime() <= now) return 'Ended by itself: not used for 30 days';
  return 'Not working: this person cannot use the connector now';
}

/** Running connections first (newest first inside each group, as they arrive). */
export function splitConnections<T extends { live: boolean }>(all: T[]): { running: T[]; ended: T[] } {
  return { running: all.filter((c) => c.live), ended: all.filter((c) => !c.live) };
}
