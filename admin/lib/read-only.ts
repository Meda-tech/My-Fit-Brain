// Read-only mode (owner, 2026-12-05): while a super admin has it on in Settings, the team (everyone but super admins)
// can read the admin but not add or change anything. Pure values here; the read and the guard live in
// lib/services/read-only.ts.

export interface ReadOnlyState {
  on: boolean;
  /** When it was last switched (on or off). */
  changedAt: string | null;
  changedByName: string | null;
}

export const READ_ONLY_OFF: ReadOnlyState = { on: false, changedAt: null, changedByName: null };

/** The answer to every save while read-only mode is on (shown where the form shows its errors). */
export const READ_ONLY_MESSAGE =
  'Data is being updated right now, so nothing can be added or changed. Note it down and add it once the update is finished.';

/** The banner on every admin page while it is on. */
export const READ_ONLY_BANNER = {
  team: {
    title: 'Data is being updated. You can only read for now.',
    text: 'You cannot add or change anything until this is finished. If something needs to be recorded, write it in your own notes and add it to the system once the update is done.',
  },
  superAdmin: {
    title: 'Read-only mode is on. The team can only read.',
    text: 'You can still make changes. Switch it off in Settings when the update is done.',
  },
} as const;

/** Super admins are never blocked; everyone else is while it is on. */
export function isBlocked(state: Pick<ReadOnlyState, 'on'>, role: string | null | undefined): boolean {
  return state.on && role !== 'super_admin';
}
