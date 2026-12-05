// Custom payment plan of one client package (owner, 2026-12-05; migration 20261205100000_package_plans.sql): the
// words and small rules the admin screens show. No database access. A plan is a list of instalments, each "pay ₹X
// before Session N". Only the instalments change: the package price, the advance and the number of sessions never do.
// The database checks everything again (package_plan_save()).

import { rupees, type Milestone } from './package';

/** One instalment: this amount is paid before this session. */
export interface PlanInstalment {
  session: number;
  amount_paise: number;
}

/** A custom plan as stored (package_plans). `ended_at` empty = the plan in use. */
export interface PackagePlan {
  id: string;
  instalments: PlanInstalment[];
  /** Paid in total before a session: the running total of the instalments. */
  milestones: Milestone[];
  /** The first instalment: paid in total to start the sessions. */
  start_paise: number;
  total_paise: number;
  reason: string;
  created_at: string;
  created_by_name: string | null;
  ended_at: string | null;
  ended_by_name: string | null;
  ended_reason: string | null;
}

export const PLAN_COLUMNS = 'id, purchase_id, instalments, milestones, start_paise, total_paise, reason, created_at, created_by_name, ended_at, ended_by_name, ended_reason';

export const PLAN_REASON_MIN = 3;
export const PLAN_REASON_MAX = 300;
/** What the database writes on a plan that a newer plan replaced. */
export const PLAN_REPLACED = 'Replaced by a new plan';

export const PLAN_SAVE_FAILED = 'The payment plan could not be saved. Please try again.';
export const PLAN_ONLY_SUPER_ADMIN = 'Only super admins can make a payment plan.';

const RUPEES = /^\d{1,7}$/;
const clean = (v: unknown) => (typeof v === 'string' ? v.replace(/[,\s₹]/g, '') : typeof v === 'number' ? String(v) : '');

/** Instalments as stored in the database (jsonb), read safely. */
export function readInstalments(raw: unknown): PlanInstalment[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r) => r as { session?: unknown; amount_paise?: unknown })
    .filter((r) => Number.isInteger(r.session) && Number.isInteger(r.amount_paise))
    .map((r) => ({ session: r.session as number, amount_paise: r.amount_paise as number }));
}

/** The running total: paid in total before each instalment's session. */
export function planMilestones(instalments: PlanInstalment[]): Milestone[] {
  let sum = 0;
  return instalments.map((i) => ({ session: i.session, paid_paise: (sum += i.amount_paise) }));
}

/**
 * Milestones (paid in total before a session) as instalments: what is added at each one. Used to show the standard
 * plan from Settings in the same words, and to fill the form with the plan in use.
 */
export function instalmentsOf(milestones: Milestone[], totalPaise: number): PlanInstalment[] {
  let sum = 0;
  const out: PlanInstalment[] = [];
  for (const m of [...milestones].sort((a, b) => a.session - b.session)) {
    const upTo = Math.min(m.paid_paise, totalPaise);
    if (upTo > sum) {
      out.push({ session: m.session, amount_paise: upTo - sum });
      sum = upTo;
    }
  }
  return out;
}

/**
 * Checks the plan form (amounts typed in whole rupees). The same rules as the database: at least one instalment, the
 * first before Session 1, sessions going up from 1 to the package's number of sessions, every amount above zero, and
 * together exactly the package amount. A row left empty is dropped.
 */
export function parsePlan(
  rows: { session: unknown; amount: unknown }[],
  pkg: { totalPaise: number; sessions: number }
): { ok: true; value: PlanInstalment[] } | { ok: false; error: string } {
  const filled = (Array.isArray(rows) ? rows : []).filter((r) => clean(r.amount) !== '');
  if (filled.length === 0) return { ok: false, error: 'Add at least one instalment.' };
  if (filled.length > pkg.sessions) return { ok: false, error: `At most one instalment per session (${pkg.sessions} sessions).` };
  const value: PlanInstalment[] = [];
  for (const row of filled) {
    const session = clean(row.session);
    const amount = clean(row.amount);
    if (!/^\d{1,3}$/.test(session) || !RUPEES.test(amount)) return { ok: false, error: 'Each instalment needs a session number and an amount in whole rupees.' };
    const last = value.at(-1);
    if (!last && Number(session) !== 1) return { ok: false, error: 'The first instalment is paid before Session 1.' };
    if ((last && Number(session) <= last.session) || Number(session) > pkg.sessions) {
      return { ok: false, error: `Instalment sessions must go up, from 1 to ${pkg.sessions}.` };
    }
    if (Number(amount) < 1) return { ok: false, error: 'Enter each amount in whole rupees.' };
    value.push({ session: Number(session), amount_paise: Number(amount) * 100 });
  }
  const sum = value.reduce((s, i) => s + i.amount_paise, 0);
  if (sum !== pkg.totalPaise) {
    return { ok: false, error: `The instalments add up to ${rupees(sum)}. They must add up to the package amount (${rupees(pkg.totalPaise)}).` };
  }
  return { ok: true, value };
}

/** Checks the reason typed with a plan. */
export function parsePlanReason(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value.length < PLAN_REASON_MIN || value.length > PLAN_REASON_MAX) return { ok: false, error: `Write the reason (${PLAN_REASON_MIN} to ${PLAN_REASON_MAX} characters).` };
  return { ok: true, value };
}

/** "₹15,750 before Session 1 · ₹15,750 before Session 5". */
export function planText(instalments: PlanInstalment[]): string {
  return instalments.map((i) => `${rupees(i.amount_paise)} before Session ${i.session}`).join(' · ');
}

export interface InstalmentState extends PlanInstalment {
  /** Paid in total needed before this session. */
  upTo_paise: number;
  /** How much of this instalment is paid. */
  paid_paise: number;
  state: 'paid' | 'part' | 'due';
}

/** Each instalment with how much of it is paid, for an amount paid in total (payments fill the instalments in order). */
export function instalmentStates(instalments: PlanInstalment[], paidPaise: number): InstalmentState[] {
  let before = 0;
  return instalments.map((i) => {
    const upTo = before + i.amount_paise;
    const paid = Math.min(Math.max(paidPaise - before, 0), i.amount_paise);
    before = upTo;
    return { ...i, upTo_paise: upTo, paid_paise: paid, state: paid >= i.amount_paise ? 'paid' : paid > 0 ? 'part' : 'due' };
  });
}

/** One line of a journey: a plan was made, changed, or the client went back to the standard plan. */
export interface PlanEvent {
  at: string;
  title: string;
  detail: string;
  by: string | null;
}

/** The history of a purchase's plans as journey lines, oldest first. */
export function planEvents(plans: PackagePlan[]): PlanEvent[] {
  const sorted = [...plans].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const events: PlanEvent[] = [];
  sorted.forEach((p, i) => {
    const replaces = i > 0 && sorted[i - 1].ended_reason === PLAN_REPLACED;
    events.push({
      at: p.created_at,
      title: replaces ? 'Custom payment plan changed' : 'Custom payment plan made',
      detail: `${planText(p.instalments)} · Reason: ${p.reason}`,
      by: p.created_by_name,
    });
    if (p.ended_at && p.ended_reason !== PLAN_REPLACED) {
      events.push({ at: p.ended_at, title: 'Back to the standard payment plan', detail: `Reason: ${p.ended_reason ?? '—'}`, by: p.ended_by_name });
    }
  });
  return events.sort((a, b) => a.at.localeCompare(b.at));
}

/** Rows as read from package_plans → the plan in use (or null) and every version, oldest first. */
export function readPlans(raw: unknown): { plan: PackagePlan | null; plans: PackagePlan[] } {
  const plans = (Array.isArray(raw) ? raw : [])
    .map((r) => r as Omit<PackagePlan, 'instalments' | 'milestones'> & { instalments: unknown; milestones: unknown })
    .map((r): PackagePlan => ({
      id: r.id,
      instalments: readInstalments(r.instalments),
      milestones: planMilestones(readInstalments(r.instalments)),
      start_paise: r.start_paise,
      total_paise: r.total_paise,
      reason: r.reason,
      created_at: r.created_at,
      created_by_name: r.created_by_name,
      ended_at: r.ended_at,
      ended_by_name: r.ended_by_name,
      ended_reason: r.ended_reason,
    }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  return { plan: plans.find((p) => !p.ended_at) ?? null, plans };
}
