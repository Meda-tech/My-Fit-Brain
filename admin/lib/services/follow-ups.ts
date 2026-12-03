import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import { presentationLabel } from '../booking';
import { isFollowTeam, type FollowKind, type FollowStaff, type FollowTask } from '../follow-ups';

// Team follow-ups (owner, 2026-12-03): what the process coordinator (PC) reads. Read only; nothing here writes.
// The tasks come from pc_tasks(), called with the signed-in staff member's own session: the database gives them to an
// active PC or super admin only, and of the client only a name (or "Number ending 1234"). The team list (names and
// roles of the active coordinators, CRM and counsellors) is read with the service role after the role check here,
// because staff cannot read other profiles under RLS.

export const FOLLOW_UP_ROLES = ['super_admin', 'pc'] as const;

export function canViewFollowUps(role: string): boolean {
  return (FOLLOW_UP_ROLES as readonly string[]).includes(role);
}

interface RawTask {
  task_id: string;
  team: string;
  kind: string;
  session_no: number | null;
  owner_id: string | null;
  owner_name: string | null;
  client_label: string;
  due_at: string;
  slot_date: string | null;
  slot_start: string | null;
  slot_end: string | null;
  calls_made: number | null;
  last_call_at: string | null;
  last_call_choice: string | null;
}

/** Every open task of the team, soonest due first, and the active team members. */
export async function listFollowUps(): Promise<{ tasks: FollowTask[]; staff: FollowStaff[] }> {
  const { profile } = await requireStaff();
  if (!canViewFollowUps(profile.role)) return { tasks: [], staff: [] };
  const db = await createClient();
  const [tasks, staff] = await Promise.all([
    db.rpc('pc_tasks'),
    createAdminClient()
      .from('profiles')
      .select('id, full_name, role')
      .in('role', ['coordinator', 'crm', 'counsellor'])
      .eq('is_active', true)
      .order('full_name'),
  ]);
  if (tasks.error) {
    // Before the migration 20261203100000 the function does not exist: nothing to show.
    if (tasks.error.code !== '42883' && tasks.error.code !== 'PGRST202') throw new Error(`Could not read the team's tasks: ${tasks.error.message}`);
  }
  return {
    tasks: ((tasks.data ?? []) as RawTask[])
      .filter((r) => isFollowTeam(r.team))
      .map((r) => ({
        id: r.task_id,
        team: r.team as FollowTask['team'],
        kind: r.kind as FollowKind,
        session_no: r.session_no,
        owner_id: r.owner_id,
        owner_name: r.owner_name,
        client_label: r.client_label,
        due_at: r.due_at,
        slot: r.slot_date && r.slot_start ? presentationLabel(r.slot_date, r.slot_start, r.slot_end) : null,
        calls_made: r.calls_made ?? 0,
        last_call_at: r.last_call_at,
        last_call_choice: r.last_call_choice,
      })),
    staff: ((staff.data ?? []) as { id: string; full_name: string; role: string }[])
      .filter((s) => isFollowTeam(s.role))
      .map((s) => ({ id: s.id, full_name: s.full_name, team: s.role as FollowStaff['team'] })),
  };
}
