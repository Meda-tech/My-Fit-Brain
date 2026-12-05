import 'server-only';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import { PLAN_COLUMNS, PLAN_ONLY_SUPER_ADMIN, PLAN_SAVE_FAILED, parsePlan, parsePlanReason, readPlans, type PackagePlan } from '../package-plan';

// Custom payment plan of one client package (owner, 2026-12-05; migration 20261205100000_package_plans.sql).
// Super admins make, change and end a plan, before or after the handover to CRM; the client's coordinator and CRM
// only read it. Only the instalments change: the price, the advance and the sessions never do. The database checks
// every rule again and applies the plan at once (start amount, locked sessions, CRM calls).

/** Messages of the database that are shown as they are (each is plain English and says what to do). */
const KNOWN = [
  'Only super admins can make a payment plan.',
  'Only super admins can change a payment plan.',
  'Write the reason (3 to 300 characters).',
  'This purchase was not found.',
  'A payment plan can be made after the report presentation is done.',
  'This package is already paid in full.',
  'Add at least one instalment.',
  'At most one instalment per session',
  'Each instalment needs a session number and an amount in whole rupees.',
  'The first instalment is paid before Session 1.',
  'Instalment sessions must go up',
  'Enter each amount in whole rupees.',
  'The instalments add up to',
  'This client is already on the standard plan.',
];

function shown(message: string): string | null {
  return KNOWN.some((k) => message.includes(k)) ? message : null;
}

export type PlanResult = { ok: true } | { ok: false; error: string };

/**
 * Makes (or replaces) the custom payment plan of an assessment purchase's package. `rows`: one per instalment, the
 * session it is paid before and the amount in whole rupees.
 */
export async function savePackagePlan(purchaseId: string, rows: { session: unknown; amount: unknown }[], reason: unknown): Promise<PlanResult> {
  const { profile } = await requireStaff();
  if (profile.role !== 'super_admin') return { ok: false, error: PLAN_ONLY_SUPER_ADMIN };
  const why = parsePlanReason(reason);
  if (!why.ok) return { ok: false, error: why.error };
  const admin = createAdminClient();
  // The package amount and the number of sessions, as the database has them for this purchase.
  const { data: balance, error: balanceError } = await admin.rpc('package_balance', { p_purchase: purchaseId });
  if (balanceError) {
    console.error('package_balance failed:', balanceError.message);
    return { ok: false, error: PLAN_SAVE_FAILED };
  }
  const b = (Array.isArray(balance) ? balance[0] : balance) as { total_paise: number; sessions: number; remaining_paise: number } | null;
  if (!b) return { ok: false, error: 'A payment plan can be made after the report presentation is done.' };
  if (b.remaining_paise <= 0) return { ok: false, error: 'This package is already paid in full.' };
  const parsed = parsePlan(Array.isArray(rows) ? rows : [], { totalPaise: b.total_paise, sessions: b.sessions });
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const { error } = await admin.rpc('package_plan_save', {
    p_purchase: purchaseId,
    p_instalments: parsed.value,
    p_reason: why.value,
    p_by: profile.id,
  });
  if (error) {
    const known = shown(error.message);
    if (!known) console.error('package_plan_save failed:', error.message);
    return { ok: false, error: known ?? PLAN_SAVE_FAILED };
  }
  return { ok: true };
}

/** Ends the custom plan: the package follows the standard plan from Settings again. */
export async function clearPackagePlan(purchaseId: string, reason: unknown): Promise<PlanResult> {
  const { profile } = await requireStaff();
  if (profile.role !== 'super_admin') return { ok: false, error: 'Only super admins can change a payment plan.' };
  const why = parsePlanReason(reason);
  if (!why.ok) return { ok: false, error: why.error };
  const { error } = await createAdminClient().rpc('package_plan_clear', { p_purchase: purchaseId, p_reason: why.value, p_by: profile.id });
  if (error) {
    const known = shown(error.message);
    if (!known) console.error('package_plan_clear failed:', error.message);
    return { ok: false, error: known ?? PLAN_SAVE_FAILED };
  }
  return { ok: true };
}

/**
 * The custom plans of some assessment purchases, read with the staff member's own session (RLS decides: super admins
 * all, a coordinator their own clients, a CRM their own clients' packages). By purchase id.
 */
export async function plansOfPurchases(purchaseIds: string[]): Promise<Map<string, { plan: PackagePlan | null; plans: PackagePlan[] }>> {
  const out = new Map<string, { plan: PackagePlan | null; plans: PackagePlan[] }>();
  if (purchaseIds.length === 0) return out;
  const db = await createClient();
  const { data, error } = await db.from('package_plans').select(PLAN_COLUMNS).in('purchase_id', purchaseIds);
  // Before the migration 20261205100000 the table does not exist: no custom plans.
  if (error) return out;
  const byPurchase = new Map<string, unknown[]>();
  for (const row of (data ?? []) as unknown as { purchase_id: string }[]) {
    byPurchase.set(row.purchase_id, [...(byPurchase.get(row.purchase_id) ?? []), row]);
  }
  for (const [id, rows] of byPurchase) out.set(id, readPlans(rows));
  return out;
}
