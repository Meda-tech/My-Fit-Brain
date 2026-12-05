// Read-only mode (owner, 2026-12-05): while a super admin has it on in Settings, NOBODY can add or change anything in
// the admin, super admins included (owner: "admin also need to first switch it off"). Everyone can still read every
// page. The one thing that still works is the switch itself. Pure values here; the read and the guard live in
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

/** The same answer to a super admin, who can switch it off. */
export const READ_ONLY_MESSAGE_SUPER_ADMIN =
  'Read-only mode is on, so nothing can be added or changed. Switch it off in Settings first.';

/** The banner on every admin page while it is on. */
export const READ_ONLY_BANNER = {
  team: {
    title: 'Data is being updated. You can only read for now.',
    text: 'You cannot add or change anything until this is finished. If something needs to be recorded, write it in your own notes and add it to the system once the update is done.',
  },
  superAdmin: {
    title: 'Read-only mode is on. Nobody can add or change anything.',
    text: 'This includes super admins. To add or change data, switch it off in Settings first.',
  },
} as const;

/** While it is on, every save is refused, whoever the staff member is. */
export function isBlocked(state: Pick<ReadOnlyState, 'on'>): boolean {
  return state.on;
}

/** The refusal for this staff member: the super admin's version tells them where to switch it off. */
export function refusalFor(role: string | null | undefined): string {
  return role === 'super_admin' ? READ_ONLY_MESSAGE_SUPER_ADMIN : READ_ONLY_MESSAGE;
}
