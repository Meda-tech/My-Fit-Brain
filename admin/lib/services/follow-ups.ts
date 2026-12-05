import 'server-only';
import { PLAN_COLUMNS, readPlans, type PackagePlan } from '../package-plan';
import { cache } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import { presentationLabel } from '../booking';
import { readMilestones, type PackagePayment } from '../package';
import type { PackageCall, PackageSession, SessionMove } from '../sessions';
import { followJourneyKind, isFollowTeam, type FollowKind, type FollowStaff, type FollowTask } from '../follow-ups';
import { readPurchaseDetail, type PurchaseDetail } from './purchases';
import { readPackageCalls } from './sessions';

// Team follow-ups (owner, 2026-12-03): what the process coordinator (PC) reads. Read only; nothing here writes.
// The tasks come from pc_tasks(), called with the signed-in staff member's own session: the database gives them to an
// active PC or super admin only, and of the client only a name. Everything else is read with the service role AFTER
// two checks: the role here, and (for one task's journey) that the task is in the list pc_tasks() gave this person.
// What leaves this file never holds a whole phone number: only its last 4 digits (owner, 2026-12-03).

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

type One<T> = T | T[] | null;
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v);
const lastFour = (phone: string | null | undefined): string | null => {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
};
const idsOf = (tasks: RawTask[], prefix: string) => tasks.filter((t) => t.task_id.startsWith(prefix)).map((t) => t.task_id.slice(prefix.length));

/** For every task: the purchase behind it and the last 4 digits of the client's number (service role, after the role check). */
async function taskRefs(admin: SupabaseClient, tasks: RawTask[]): Promise<Map<string, { purchase_id: string; phone_end: string | null }>> {
  const callIds = idsOf(tasks, 'call:');
  const presentationIds = idsOf(tasks, 'presentation:');
  const sessionIds = idsOf(tasks, 'session:');
  type Row = { id: string; purchase_id: string; purchases: One<{ phone: string }> };
  const [calls, presentations, sessions] = await Promise.all([
    callIds.length ? admin.from('calls').select('id, purchase_id, purchases(phone)').in('id', callIds) : null,
    presentationIds.length ? admin.from('presentation_bookings').select('id, purchase_id, purchases(phone)').in('id', presentationIds) : null,
    sessionIds.length ? admin.from('package_sessions').select('id, purchase_id:package_purchase_id, purchases(phone)').in('id', sessionIds) : null,
  ]);
  const refs = new Map<string, { purchase_id: string; phone_end: string | null }>();
  const add = (prefix: string, res: { data: unknown; error: { message: string } | null } | null) => {
    if (res?.error) throw new Error(`Could not read the team's tasks: ${res.error.message}`);
    for (const r of (res?.data ?? []) as Row[]) refs.set(prefix + r.id, { purchase_id: r.purchase_id, phone_end: lastFour(one(r.purchases)?.phone) });
  };
  add('call:', calls);
  add('presentation:', presentations);
  add('session:', sessions);
  return refs;
}

/** Every open task of the team, soonest due first, and the active team members. Once per request. */
export const listFollowUps = cache(async (): Promise<{ tasks: FollowTask[]; staff: FollowStaff[] }> => {
  const { profile } = await requireStaff();
  if (!canViewFollowUps(profile.role)) return { tasks: [], staff: [] };
  const db = await createClient();
  const admin = createAdminClient();
  const [tasks, staff] = await Promise.all([
    db.rpc('pc_tasks'),
    admin.from('profiles').select('id, full_name, role').in('role', ['coordinator', 'crm', 'counsellor']).eq('is_active', true).order('full_name'),
  ]);
  if (tasks.error) {
    // Before the migration 20261203100000 the function does not exist: nothing to show.
    if (tasks.error.code !== '42883' && tasks.error.code !== 'PGRST202') throw new Error(`Could not read the team's tasks: ${tasks.error.message}`);
  }
  const raw = ((tasks.data ?? []) as RawTask[]).filter((r) => isFollowTeam(r.team));
  const refs = await taskRefs(admin, raw);
  return {
    tasks: raw.map((r) => {
      const ref = refs.get(r.task_id);
      const unregistered = r.client_label.startsWith('Number ending ');
      return {
        id: r.task_id,
        team: r.team as FollowTask['team'],
        kind: r.kind as FollowKind,
        session_no: r.session_no,
        owner_id: r.owner_id,
        owner_name: r.owner_name,
        client_name: unregistered ? null : r.client_label,
        phone_end: ref?.phone_end ?? (unregistered ? r.client_label.slice('Number ending '.length) : null),
        purchase_id: ref?.purchase_id ?? null,
        due_at: r.due_at,
        slot: r.slot_date && r.slot_start ? presentationLabel(r.slot_date, r.slot_start, r.slot_end) : null,
        calls_made: r.calls_made ?? 0,
        last_call_at: r.last_call_at,
        last_call_choice: r.last_call_choice,
      };
    }),
    staff: ((staff.data ?? []) as { id: string; full_name: string; role: string }[])
      .filter((s) => isFollowTeam(s.role))
      .map((s) => ({ id: s.id, full_name: s.full_name, team: s.role as FollowStaff['team'] })),
  };
});

// --- One task's journey -----------------------------------------------------------------------------------------------

/** The assessment purchase behind a coordinator's call or a report presentation: everything its journey needs. */
export interface FollowAssessmentJourney {
  type: 'assessment';
  task: FollowTask;
  /** The purchase without its phone number (see `task.phone_end`). */
  purchase: Omit<PurchaseDetail, 'phone'>;
}

/** The Package purchase behind a CRM call or a session: everything its journey needs. */
export interface FollowPackageJourney {
  type: 'package';
  task: FollowTask;
  crm_name: string | null;
  sessions_total: number;
  total_paise: number;
  paid_paise: number;
  milestones: { session: number; paid_paise: number }[];
  /** Every custom payment plan of this package (for the journey lines). */
  plans: PackagePlan[];
  sessions: PackageSession[];
  payments: PackagePayment[];
  calls: PackageCall[];
}

export type FollowJourney = FollowAssessmentJourney | FollowPackageJourney;

/**
 * The journey behind one task of Team follow-ups, or null when the task is not (or no longer) in this person's list:
 * the list comes from pc_tasks(), so the database decides which purchases a PC may open. Read with the service role.
 */
export async function followUpJourney(taskId: string): Promise<FollowJourney | null> {
  const { tasks } = await listFollowUps();
  const task = tasks.find((t) => t.id === taskId);
  if (!task?.purchase_id) return null;
  const admin = createAdminClient();
  if (followJourneyKind(task) === 'assessment') {
    const detail = await readPurchaseDetail(admin, task.purchase_id, true);
    if (!detail) return null;
    const { phone: _phone, ...purchase } = detail;
    void _phone;
    return { type: 'assessment', task, purchase };
  }
  return readPackageJourney(admin, task);
}

type RawSessionMove = Omit<SessionMove, 'from_counsellor_name' | 'to_counsellor_name'> & { from_counsellor_id: string; to_counsellor_id: string };

async function readPackageJourney(admin: SupabaseClient, task: FollowTask): Promise<FollowPackageJourney | null> {
  const id = task.purchase_id!;
  const [{ data: pkg }, { data: pays }, { data: settings }, { data: rawSessions }, calls] = await Promise.all([
    admin.from('purchases').select('id, parent_purchase_id, amount_paise, crm_id').eq('id', id).eq('kind', 'package').maybeSingle(),
    admin
      .from('package_payments')
      .select('id, amount_paise, paid_at, provider, method, reference, recorded_by_name, accounts_check, refund_status, after_handover, counted_at, package_purchase_id, sessions')
      .eq('package_purchase_id', id)
      .eq('status', 'paid')
      .order('paid_at'),
    admin.from('packages').select('milestones').eq('is_active', true).maybeSingle(),
    admin
      .from('package_sessions')
      .select(
        'id, session_no, counsellor_id, on_date, start_time, end_time, status, booked_at, booked_by_name, done_at, done_by_name, ' +
          'package_session_moves(moved_at, moved_by_name, from_counsellor_id, from_date, from_start, from_end, to_counsellor_id, to_date, to_start, to_end)'
      )
      .eq('package_purchase_id', id)
      .order('session_no'),
    readPackageCalls(admin, id),
  ]);
  if (!pkg) return null;
  const p = pkg as { id: string; parent_purchase_id: string; amount_paise: number; crm_id: string | null };
  // The client's own payment plan, when a super admin made one (else the standard plan from Settings).
  const { data: rawPlans } = await admin.from('package_plans').select(PLAN_COLUMNS).eq('purchase_id', p.parent_purchase_id);
  const { plan, plans } = readPlans(rawPlans);

  type RawPay = Omit<PackagePayment, 'refund_needed' | 'proof_url'> & { refund_status: string | null; counted_at: string | null; package_purchase_id: string | null; sessions: number | null };
  const rawPays = (pays ?? []) as unknown as RawPay[];
  const counted = rawPays.filter((x) => !x.refund_status && x.counted_at).sort((a, b) => a.counted_at!.localeCompare(b.counted_at!));
  type RawSession = Omit<PackageSession, 'counsellor_name' | 'moves'> & { package_session_moves: RawSessionMove[] | null };
  const sessionRows = (rawSessions ?? []) as unknown as RawSession[];

  // Every staff name at once: the CRM, the counsellors of the sessions and of their reschedules.
  const staffIds = [
    ...new Set(
      [p.crm_id, ...sessionRows.flatMap((s) => [s.counsellor_id, ...(s.package_session_moves ?? []).flatMap((m) => [m.from_counsellor_id, m.to_counsellor_id])])].filter(
        (v): v is string => !!v
      )
    ),
  ];
  const { data: staff } = staffIds.length ? await admin.from('profiles').select('id, full_name').in('id', staffIds) : { data: [] };
  const name = new Map(((staff ?? []) as { id: string; full_name: string }[]).map((s) => [s.id, s.full_name]));
  const nameOf = (v: string | null) => (v ? name.get(v) ?? null : null);

  return {
    type: 'package',
    task,
    crm_name: nameOf(p.crm_id),
    sessions_total: counted[0]?.sessions ?? 8,
    total_paise: p.amount_paise,
    paid_paise: counted.reduce((sum, x) => sum + x.amount_paise, 0),
    plans,
    milestones: (plan ? plan.milestones : readMilestones((settings as { milestones?: unknown } | null)?.milestones))
      .map((m) => ({ session: m.session, paid_paise: Math.min(m.paid_paise, p.amount_paise) }))
      .sort((a, b) => a.paid_paise - b.paid_paise),
    sessions: sessionRows.map(({ package_session_moves, ...s }) => ({
      ...s,
      counsellor_name: nameOf(s.counsellor_id),
      moves: [...(package_session_moves ?? [])]
        .sort((a, b) => a.moved_at.localeCompare(b.moved_at))
        .map(({ from_counsellor_id, to_counsellor_id, ...m }) => ({ ...m, from_counsellor_name: nameOf(from_counsellor_id), to_counsellor_name: nameOf(to_counsellor_id) })),
    })),
    // No proof links on this page.
    payments: rawPays.map(({ refund_status, counted_at: _c, package_purchase_id: _p, sessions: _s, ...x }) => {
      void _c;
      void _p;
      void _s;
      return { ...x, proof_url: null, refund_needed: !!refund_status };
    }),
    calls,
  };
}
