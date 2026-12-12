import { cache } from 'react';

import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { getCurrentStaff } from '../auth';
import { endPass } from './analysis-passes';

// Who may use the analysis connector, and who is connected (migration 20261212100000_analysis_signin.sql).
// Reads run with the staff member's own session: the database decides what each login sees (a staff member their own
// connections and access, a super admin everyone's). The two saves, the Team switch and Disconnect, go through the
// server after the role check, and the database checks again.

/** May the signed-in staff member use the connector? Super admins and analysts by role, others by the Team switch. */
export const myAnalysisAccess = cache(async (): Promise<boolean> => {
  try {
    const db = await createClient();
    const { data, error } = await db.rpc('analysis_my_access');
    return !error && data === true;
  } catch {
    return false;
  }
});

export type EndedReason = 'disconnected' | 'access_off' | 'no_access' | 'renewal_reused' | 'code_reused';

export interface Connection {
  id: string;
  personId: string;
  personName: string;
  personRole: string;
  /** "Claude". */
  appName: string;
  connectedAt: string;
  lastUsedAt: string | null;
  /** Without a renewal by then, the connection ends by itself. */
  renewBy: string;
  endedAt: string | null;
  endedReason: EndedReason | null;
  endedByName: string | null;
  /** Still working: not ended, renewable, and the person may still use the connector. */
  live: boolean;
}

/** The signed-in staff member's connections, newest first; a super admin gets everyone's. Never a pass or its fingerprint. */
export async function listConnections(): Promise<Connection[]> {
  const db = await createClient();
  const { data, error } = await db.rpc('analysis_connections');
  if (error) {
    console.error('analysis_connections failed:', error.message);
    return [];
  }
  type Row = {
    pass_id: string; person_id: string; person_name: string; person_role: string; app_name: string;
    connected_at: string; last_used_at: string | null; renew_by: string;
    ended_at: string | null; ended_reason: EndedReason | null; ended_by_name: string | null; live: boolean;
  };
  return ((data ?? []) as Row[]).map((r) => ({
    id: r.pass_id,
    personId: r.person_id,
    personName: r.person_name,
    personRole: r.person_role,
    appName: r.app_name,
    connectedAt: r.connected_at,
    lastUsedAt: r.last_used_at,
    renewBy: r.renew_by,
    endedAt: r.ended_at,
    endedReason: r.ended_reason,
    endedByName: r.ended_by_name,
    live: r.live === true,
  }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Disconnect one connection: your own, or anyone's for a super admin. */
export async function disconnect(passId: string): Promise<{ success: boolean; error?: string }> {
  const staff = await getCurrentStaff();
  if (!staff) return { success: false, error: 'Please sign in again.' };
  if (!UUID.test(passId)) return { success: false, error: 'This connection was not found.' };
  const done = await endPass(passId, staff.profile.id);
  if (!done.ok) return { success: false, error: 'The connection could not be ended. Please try again.' };
  // Already ended, or not this person's: either way it is not running for them.
  return done.ended ? { success: true } : { success: false, error: 'This connection has already ended.' };
}

export interface AccessGiven {
  since: string;
  byName: string | null;
}

/** Team page (super admins): the staff members whose Analysis access is switched on, by profile id. */
export async function analysisAccessGiven(): Promise<Record<string, AccessGiven>> {
  const staff = await getCurrentStaff();
  if (!staff?.isSuperAdmin) return {};
  const db = await createClient();
  const { data, error } = await db.from('analysis_access').select('profile_id, allowed_at, allowed_by_name').is('ended_at', null);
  if (error) {
    console.error('analysis_access read failed:', error.message);
    return {};
  }
  const given: Record<string, AccessGiven> = {};
  for (const row of data ?? []) given[row.profile_id] = { since: row.allowed_at, byName: row.allowed_by_name };
  return given;
}

/** The refusals of analysis_access_set() that are worth showing as they are. */
const SHOWN = ['Super admins and analysts always have analysis access.', 'Team member not found.'];

/** Team page: switch Analysis access on or off for one staff member (super admins; the database checks again). */
export async function setAnalysisAccess(profileId: string, on: boolean): Promise<{ success: boolean; error?: string }> {
  const staff = await getCurrentStaff();
  if (!staff?.isSuperAdmin) return { success: false, error: 'Only super admins can change analysis access.' };
  if (!UUID.test(profileId) || typeof on !== 'boolean') return { success: false, error: 'Team member not found.' };
  const { error } = await createAdminClient().rpc('analysis_access_set', { p_profile: profileId, p_on: on, p_by: staff.profile.id });
  if (error) {
    console.error('analysis_access_set failed:', error.message);
    return { success: false, error: SHOWN.find((text) => error.message.includes(text)) ?? 'Analysis access could not be saved. Please try again.' };
  }
  return { success: true };
}
