import { cache } from 'react';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { getCurrentStaff, requireStaff } from '../auth';
import { READ_ONLY_OFF, isBlocked, refusalFor, type ReadOnlyState } from '../read-only';

// Read-only mode (migration 20261205000000_read_only_mode.sql). The switch is read with the staff member's own
// session (RLS: every active staff member); only read_only_set() changes it, for a super admin.

/** Is read-only mode on? One read per request, however many places ask. */
export const getReadOnly = cache(async (): Promise<ReadOnlyState> => {
  const db = await createClient();
  const { data, error } = await db.from('read_only_mode').select('is_on, changed_at, changed_by_name').maybeSingle();
  if (error || !data) return READ_ONLY_OFF;
  return { on: data.is_on === true, changedAt: data.changed_at ?? null, changedByName: data.changed_by_name ?? null };
});

/**
 * The guard at the top of every admin save (server action): the read-only message while read-only mode is on, for
 * everyone, super admins included; else null. A visitor who is not signed in gets null here: the service behind the
 * action refuses them as before. The switch itself (setReadOnly) is the one save it never guards.
 */
export async function readOnlyRefusal(): Promise<string | null> {
  const staff = await getCurrentStaff();
  if (!staff) return null;
  const state = await getReadOnly();
  return isBlocked(state) ? refusalFor(staff.profile.role) : null;
}

/** Settings: switch read-only mode on or off (super admins; the database checks again). */
export async function setReadOnly(on: boolean): Promise<{ success: boolean; error?: string }> {
  const { profile } = await requireStaff();
  if (profile.role !== 'super_admin') return { success: false, error: 'Only super admins can switch read-only mode.' };
  if (typeof on !== 'boolean') return { success: false, error: 'Choose on or off.' };
  const { error } = await createAdminClient().rpc('read_only_set', { p_on: on, p_by: profile.id });
  if (error) {
    console.error('read_only_set failed:', error.message);
    return { success: false, error: 'The switch could not be saved. Please try again.' };
  }
  return { success: true };
}
