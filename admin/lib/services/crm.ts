import 'server-only';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import { readMilestones, type Milestone, type PackagePayment } from '../package';
import { callKind, isCrmCallKind, type CrmCallKind } from '../calls';

// The CRM page (owner, 2026-11-24): the Package purchases that have started. A CRM sees only their own clients',
// super admins all. Everything is read with the signed-in staff member's own session, so the DATABASE decides:
//   * crm_packages() returns only what CRM needs (client name, phone, package, started on, paid so far, remaining,
//     next milestone) for the rows the caller may see; it is the only way a CRM login reads a client's name;
//   * package_payments: a CRM reads the payments of their own clients' packages (RLS).
// A CRM login reads no assessment, answer, report, conclusion or safety alert anywhere (RESTRICTIVE rules).

export const CRM_ROLES = ['super_admin', 'crm'] as const;
export function canViewCrm(role: string): boolean {
  return (CRM_ROLES as readonly string[]).includes(role);
}

export interface CrmPackageRow {
  /** The Package purchase. */
  id: string;
  /** Its assessment purchase (package payments are added against it). */
  parent_purchase_id: string;
  client_name: string | null;
  phone: string;
  crm_id: string | null;
  crm_name: string | null;
  package_name: string | null;
  sessions: number | null;
  frequency: string | null;
  started_at: string | null;
  total_paise: number;
  paid_paise: number;
  remaining_paise: number;
  /** The next milestone; both empty when the package is paid in full. next_session empty = "in full". */
  next_session: number | null;
  next_paid_paise: number | null;
  milestones: Milestone[];
  /** Sessions marked done (the "3/8" of the dashboard; the package's number of sessions is `sessions`). */
  sessions_done: number;
  /** The session that is booked and not done yet, or null ("Not booked"). */
  booked: { session_no: number; on_date: string; start_time: string; end_time: string } | null;
  /** The open CRM call, soonest due, or null. `shows_at` is when it enters My tasks. */
  open_call: { kind: CrmCallKind; session_no: number; shows_at: string; due_at: string } | null;
  /** A done session has no feedback yet: that session's number (the earliest), else null. */
  feedback_pending: number | null;
}

interface ProgressRow {
  package_id: string;
  sessions_done: number;
  sessions: number;
  next_session_no: number | null;
  next_on_date: string | null;
  next_start_time: string | null;
  next_end_time: string | null;
  call_kind: string | null;
  call_session_no: number | null;
  call_shows_at: string | null;
  call_due_at: string | null;
}

/** The Package purchases this staff member may see, newest first, with their sessions and open call. */
export async function listCrmPackages(): Promise<CrmPackageRow[]> {
  const { profile } = await requireStaff();
  if (!canViewCrm(profile.role)) return [];
  const db = await createClient();
  // Both at the same time: the packages, and their progress (sessions done, next session, open call).
  const [{ data, error }, progress, pending] = await Promise.all([db.rpc('crm_packages'), db.rpc('crm_package_progress'), db.rpc('crm_feedback_pending')]);
  if (error) {
    // Before the migration 20261124000000 the function does not exist: an empty page.
    if (error.code === '42883' || error.code === 'PGRST202') return [];
    throw new Error(`Could not read packages: ${error.message}`);
  }
  // Before the migration 20261129100000 the progress function does not exist: the rows show without it.
  const byPackage = new Map(((progress.error ? [] : progress.data ?? []) as ProgressRow[]).map((p) => [p.package_id, p]));
  // Before the migration 20261130000000 the function does not exist: no marker.
  const pendingBy = new Map(((pending.error ? [] : pending.data ?? []) as { package_id: string; session_no: number }[]).map((x) => [x.package_id, x.session_no]));
  type Raw = Omit<CrmPackageRow, 'milestones' | 'sessions_done' | 'booked' | 'open_call' | 'feedback_pending'> & { milestones: unknown };
  return ((data ?? []) as Raw[]).map((r) => {
    const p = byPackage.get(r.id);
    const kind = p?.call_kind ? callKind(p.call_kind) : null;
    return {
      ...r,
      sessions: r.sessions ?? p?.sessions ?? null,
      milestones: readMilestones(r.milestones),
      sessions_done: p?.sessions_done ?? 0,
      booked:
        p?.next_session_no && p.next_on_date && p.next_start_time && p.next_end_time
          ? { session_no: p.next_session_no, on_date: p.next_on_date, start_time: p.next_start_time, end_time: p.next_end_time }
          : null,
      open_call: kind && isCrmCallKind(kind) && p?.call_due_at ? { kind, session_no: p.call_session_no ?? 1, shows_at: p.call_shows_at ?? p.call_due_at, due_at: p.call_due_at } : null,
      feedback_pending: pendingBy.get(r.id) ?? null,
    };
  });
}

/** CRM staff, for the super admin's filter. */
export async function listCrmStaff(): Promise<{ id: string; full_name: string }[]> {
  const { profile } = await requireStaff();
  if (profile.role !== 'super_admin') return [];
  const { data } = await createAdminClient().from('profiles').select('id, full_name').eq('role', 'crm').order('full_name');
  return (data ?? []) as { id: string; full_name: string }[];
}

/**
 * The paid package payments of one package, oldest first, with their proof links. RLS: a CRM reads only the payments
 * that belong to their own clients' packages; super admins also see a payment kept apart for a refund.
 */
export async function crmPackagePayments(parentPurchaseId: string): Promise<PackagePayment[]> {
  const { profile } = await requireStaff();
  if (!canViewCrm(profile.role)) return [];
  const db = await createClient();
  const { data, error } = await db
    .from('package_payments')
    .select('id, amount_paise, paid_at, provider, method, reference, proof_url, recorded_by_name, accounts_check, refund_status, after_handover')
    .eq('purchase_id', parentPurchaseId)
    .eq('status', 'paid')
    .order('paid_at');
  if (error) throw new Error(`Could not read package payments: ${error.message}`);
  type Raw = Omit<PackagePayment, 'refund_needed'> & { refund_status: string | null };
  return ((data ?? []) as unknown as Raw[]).map(({ refund_status, ...p }) => ({ ...p, refund_needed: !!refund_status }));
}
