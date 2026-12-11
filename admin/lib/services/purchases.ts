import { cache } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import {
  PURCHASE_STATUSES,
  currentStage,
  type JourneyStage,
  type PurchaseRowStatus,
  type PurchaseTab,
  type StageRow,
} from '../purchases';
import { callKind } from '../calls';
import type { AssessmentProgress, CallChoice, CallEvent, CallKind, CallOutcome, CallReason } from '../calls';
import type { Presentation, PresentationMove } from '../booking';
import { readMilestones, type Milestone, type PackagePayment, type PackageState } from '../package';
import { PLAN_COLUMNS, readPlans } from '../package-plan';
import type { PaymentProvider, PaymentStatus, RefundStatus } from './payments';
import { preload, questionnaireNames, staffNames } from './lookups';

// Purchases (step 1) and their calls (step 2). Reads use the staff session, so RLS decides: super admins see every
// row, a coordinator only the rows of their own clients, counsellors none. Nothing here writes: the database keeps
// the rows and calls up to date from payments and assessments.
// One table holds both: purchases (paid, refunded, cancelled) and payment attempts (not_paid: tried on the pay
// page, not paid). Shown: open attempts and attempts closed as Not interested (tab Unpaid); an attempt replaced by
// a later try or purchase of the same phone and assessment is never shown. When the phone pays, the same row
// becomes the purchase, so it moves from Unpaid to Paid by itself, with the same coordinator.

export const PURCHASE_ROLES = ['super_admin', 'coordinator'] as const;

export function canViewPurchases(role: string): boolean {
  return (PURCHASE_ROLES as readonly string[]).includes(role);
}

export const PURCHASE_PAGE_SIZE = 50;

export interface OpenCall {
  id: string;
  kind: CallKind;
  due_at: string;
}

export interface PurchaseRow {
  id: string;
  kind: string;
  test_code: string;
  test_name: string;
  phone: string;
  client_name: string | null;
  amount_paise: number;
  status: PurchaseRowStatus;
  /** An unpaid attempt closed from its Payment call as Not interested. */
  not_interested: boolean;
  source: 'pay_page' | 'manual';
  coordinator_name: string | null;
  paid_at: string | null;
  created_at: string;
  /** How many payments (tries) the row holds. */
  tries: number;
  /** The time of the latest try, and whether it failed. */
  last_tried_at: string;
  last_try_failed: boolean;
  /** The call that is open now (one at most at a time: payment while unpaid, assessment once paid). */
  open_call: OpenCall | null;
  /** How far the client got with the assessment (paid rows). */
  assessment_progress: AssessmentProgress;
  /** The booked report presentation (step 4), if any. */
  presentation: Presentation | null;
  /** Paid, assessment completed, nothing booked yet: Book presentation is possible. */
  can_book: boolean;
  /** Paid (or last tried) more than 7 days before go-live: no automatic calls (booked by hand); "Before the system". */
  before_system: boolean;
  /** An old paid purchase, assessment completed, no presentation yet: a super admin may mark the presentation done. */
  can_mark_presentation_admin: boolean;
  /** The Package call (step 5), open or closed, if there is one. */
  package_call: { status: 'open' | 'closed'; outcome: CallOutcome | null; due_at: string } | null;
  /**
   * The package of this assessment purchase: the payments this staff member sees (a coordinator: only those made up
   * to the handover to CRM), paid so far, the package amount, the start amount and whether it has started.
   */
  pkg: PackageState;
  /** Report presentation done, the package not started yet and not paid in full: Add package payment is possible. */
  can_add_package_payment: boolean;
  stages: StageRow[];
  current_stage: JourneyStage | null;
}

export interface PurchasePayment {
  id: string;
  provider: PaymentProvider;
  status: PaymentStatus;
  refund_status: RefundStatus | null;
  method: string | null;
  amount_paise: number;
  currency: string;
  paid_at: string | null;
  created_at: string;
  reference: string | null;
  provider_order_id: string;
  provider_payment_id: string | null;
  proof_url: string | null;
  recorded_by_name: string | null;
  /** Manual payments only: "pending" until Accounts has checked it. */
  accounts_check: 'pending' | 'checked' | null;
  /** The assessment this payment started (paid payments only): when it was started and completed. */
  attempt: { started_at: string | null; completed_at: string | null } | null;
  /** Safety net: paid a second time while this purchase was open. Refund needed; it starts no journey. */
  extra_paid: boolean;
}

export interface CallLogRow {
  id: string;
  at: string;
  entry: 'call' | 'event';
  choice: CallChoice | null;
  reason: CallReason | null;
  note: string | null;
  follow_up_at: string | null;
  event: CallEvent | null;
  by_name: string | null;
}

export interface CallRow {
  id: string;
  kind: CallKind;
  status: 'open' | 'closed';
  outcome: CallOutcome | null;
  created_at: string;
  due_at: string;
  closed_at: string | null;
  /** Why a rule closed the call, in words (e.g. paid more than 7 days before go-live). */
  closed_note: string | null;
  logs: CallLogRow[];
  /** Earlier "Mark as call done" entries (Not interested needs at least 2). */
  prior_calls: number;
}

export interface PurchaseDetail extends PurchaseRow {
  payments: PurchasePayment[];
  calls: CallRow[];
  /** Pay page tries refused because this purchase was open ("Tried again – blocked"; no order made). */
  blocked_tries: { at: string; signed_in: boolean }[];
}

/** The staff member's own session (RLS decides), or the service role after a role check (Team follow-ups). */
type Db = SupabaseClient;

const COLUMNS =
  'id, kind, test_code, phone, client_id, amount_paise, status, closed_reason, source, coordinator_id, paid_at, created_at, before_system, ' +
  // The linked client's name and how far each paid try's assessment got come with the row (no second trip).
  'clients!purchases_client_id_fkey(full_name), ' +
  'purchase_stages(stage, position, planned_at, done_at, status), purchase_payments(payments(created_at, status, attempt_id, attempts(status))), ' +
  'calls(id, kind, status, outcome, due_at, closed_at), ' +
  'presentation_bookings(id, counsellor_id, on_date, start_time, end_time, marked_by_admin, status, booked_at, booked_by_name, done_at, done_by_name, ' +
  'presentation_booking_moves(moved_at, moved_by_name, reason, from_counsellor_name, from_date, from_start, from_end, to_counsellor_name, to_date, to_start, to_end)), ' +
  'package_payments!package_payments_purchase_id_fkey(id, amount_paise, paid_at, provider, method, status, refund_status, counted_at, after_handover, package_purchase_id, reference, proof_url, recorded_by_name, accounts_check, price_paise, advance_paise), ' +
  `package_plans(${PLAN_COLUMNS})`;

/** Rows shown on the screen: purchases, open attempts and attempts closed as Not interested. */
const SHOWN = 'status.neq.not_paid,closed_at.is.null,closed_reason.eq.not_interested';
const UNPAID_SHOWN = 'closed_at.is.null,closed_reason.eq.not_interested';

type One<T> = T | T[] | null;
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v);

interface RawPurchase {
  id: string;
  kind: string;
  /** Computed in the database (before_system()): paid, or last tried, more than 7 days before go-live. */
  before_system: boolean;
  test_code: string;
  phone: string;
  client_id: string | null;
  /** The linked client, as this staff member may read it. */
  clients: One<{ full_name: string }>;
  amount_paise: number;
  status: PurchaseRowStatus;
  closed_reason: 'replaced' | 'not_interested' | 'not_needed' | null;
  source: 'pay_page' | 'manual';
  coordinator_id: string | null;
  paid_at: string | null;
  created_at: string;
  purchase_stages: StageRow[] | null;
  purchase_payments: { payments: One<RawTry> }[] | null;
  calls: { id: string; kind: CallKind; status: string; outcome: CallOutcome | null; due_at: string; closed_at: string | null }[] | null;
  presentation_bookings: (Omit<Presentation, 'counsellor_name' | 'moves'> & { status: string; presentation_booking_moves: PresentationMove[] | null })[] | null;
  package_payments: RawPackagePayment[] | null;
  /** Custom payment plans of this purchase (every version), as stored. */
  package_plans: unknown;
}

export interface RawPackagePayment {
  id: string;
  amount_paise: number;
  paid_at: string | null;
  provider: 'razorpay' | 'offline';
  method: string | null;
  status: string;
  refund_status: string | null;
  counted_at: string | null;
  after_handover: boolean;
  package_purchase_id: string | null;
  reference: string | null;
  proof_url: string | null;
  recorded_by_name: string | null;
  accounts_check: 'pending' | 'checked' | null;
  price_paise: number;
  advance_paise: number;
}

export interface PackageAmounts {
  price_paise: number;
  first_min_paise: number;
  start_paise: number;
  /** The standard plan: paid in total before a session. */
  milestones: Milestone[];
}

/**
 * The amounts of the active package, for the screens of staff who work with purchases (super admins and
 * coordinators; read with the service role after the role check, once per request). Null for everyone else.
 */
export const packageAmounts = cache(async (): Promise<PackageAmounts | null> => {
  const { profile } = await requireStaff();
  // The process coordinator needs the amounts too: Team follow-ups shows a purchase journey.
  if (!canViewPurchases(profile.role) && profile.role !== 'pc') return null;
  const { data, error } = await createAdminClient().from('packages').select('price_paise, first_min_paise, start_paise, milestones').eq('is_active', true).maybeSingle();
  // Before the migration 20261124000000 the new columns do not exist: no amounts.
  if (error || !data) return null;
  const row = data as Omit<PackageAmounts, 'milestones'> & { milestones: unknown };
  return { ...row, milestones: readMilestones(row.milestones) };
});

/**
 * The package of an assessment purchase from the package payments this staff member read (RLS: a coordinator reads
 * only those made up to the handover). `fullView`: super admins see every payment, so the remaining amount is known.
 */
export function packageState(
  payments: RawPackagePayment[],
  purchase: { amount_paise: number },
  packageCall: { status: string; outcome: CallOutcome | null; closed_at: string | null } | null,
  amounts: PackageAmounts | null,
  fullView: boolean,
  /** The purchase's custom payment plans as stored (package_plans); the one in use sets the start amount. */
  rawPlans: unknown = null
): PackageState {
  const { plan, plans } = readPlans(rawPlans);
  const paid = payments.filter((p): p is RawPackagePayment & { paid_at: string } => p.status === 'paid' && !!p.paid_at);
  const counted = paid.filter((p) => !p.refund_status && p.counted_at).sort((a, b) => a.counted_at!.localeCompare(b.counted_at!));
  const callStarted = packageCall?.status === 'closed' && (packageCall.outcome === 'package_started' || packageCall.outcome === 'package_paid');
  const started = callStarted || counted.some((p) => p.package_purchase_id);
  // The package amount is fixed by the first payment that counted; before that it follows the settings.
  const first = counted[0];
  const total = first
    ? first.price_paise - first.advance_paise
    : amounts && amounts.price_paise > purchase.amount_paise
      ? amounts.price_paise - purchase.amount_paise
      : null;
  return {
    payments: paid
      .sort((a, b) => a.paid_at.localeCompare(b.paid_at))
      .map((p): PackagePayment => ({
        id: p.id,
        amount_paise: p.amount_paise,
        paid_at: p.paid_at,
        provider: p.provider,
        method: p.method,
        reference: p.reference,
        proof_url: p.proof_url,
        recorded_by_name: p.recorded_by_name,
        accounts_check: p.accounts_check,
        refund_needed: !!p.refund_status,
        after_handover: p.after_handover,
      })),
    paid_paise: counted.reduce((sum, p) => sum + p.amount_paise, 0),
    total_paise: total,
    start_paise: total === null ? null : Math.min(plan?.start_paise ?? amounts?.start_paise ?? total, total),
    started,
    started_at: started ? (callStarted ? packageCall!.closed_at : null) : null,
    complete: fullView || !started,
    plan,
    plans,
    milestones: plan ? plan.milestones : amounts?.milestones ?? [],
  };
}

export interface NameLookup {
  client: (r: { client_id: string | null; phone: string }) => string | null;
  coordinator: (id: string | null) => string | null;
  test: (code: string) => string;
}

/**
 * Names for rows: the client (linked, else registered with the number), any staff member (coordinator, counsellor),
 * the assessment. The staff and assessment names are the request's shared lookups (read once, see lookups.ts). A row
 * that brings its linked client's name (`client_name`, read together with the row; null = not readable) needs no
 * read here; the only read left then is for numbers not linked to a client.
 */
export async function nameLookup(db: Db, rows: { client_id: string | null; phone: string; client_name?: string | null }[]): Promise<NameLookup> {
  const clientIds = [...new Set(rows.filter((r) => r.client_name === undefined).map((r) => r.client_id).filter((v): v is string => !!v))];
  const phones = [...new Set(rows.filter((r) => !r.client_id).map((r) => r.phone))];
  // Client phones are stored as +91…; older rows may hold 91… or the 10 digits.
  const phoneForms = phones.flatMap((p) => [p, p.replace(/^\+/, ''), p.slice(-10)]);
  const [byId, byPhone, staffName, testName] = await Promise.all([
    clientIds.length ? db.from('clients').select('id, full_name').in('id', clientIds) : null,
    phoneForms.length ? db.from('clients').select('full_name, phone').in('phone', phoneForms) : null,
    staffNames(),
    questionnaireNames(),
  ]);
  const idName = new Map(((byId?.data ?? []) as { id: string; full_name: string }[]).map((c) => [c.id, c.full_name]));
  for (const r of rows) if (r.client_id && r.client_name) idName.set(r.client_id, r.client_name);
  const phoneName = new Map(((byPhone?.data ?? []) as { full_name: string; phone: string }[]).map((c) => [c.phone.slice(-10), c.full_name]));
  return {
    client: (r) => (r.client_id ? idName.get(r.client_id) ?? null : phoneName.get(r.phone.slice(-10)) ?? null),
    coordinator: (id) => (id ? staffName.get(id) ?? null : null),
    test: (code) => testName.get(code) ?? code,
  };
}

/** One payment (try) of a row; a paid one carries the assessment it started. */
type RawTry = { created_at: string; status: string; attempt_id: string | null; attempts?: One<{ status: string }> };

/** How far the client got with the assessment, from the row's own tries. */
export function assessmentProgressOf(tries: { attempts?: One<{ status: string }> }[]): AssessmentProgress {
  const s = tries.map((p) => one(p.attempts ?? null)?.status);
  return s.includes('completed') ? 'completed' : s.includes('in_progress') ? 'in_progress' : 'not_started';
}

async function withNames(db: Db, raw: RawPurchase[], fullView: boolean): Promise<PurchaseRow[]> {
  const [names, amounts] = await Promise.all([
    nameLookup(db, raw.map((r) => ({ client_id: r.client_id, phone: r.phone, client_name: one(r.clients)?.full_name ?? null }))),
    packageAmounts(),
  ]);
  return raw.map(({ purchase_stages, purchase_payments, calls, presentation_bookings, package_payments, package_plans, client_id, clients: linked, coordinator_id, closed_reason, ...r }) => {
    const packageCall = (calls ?? []).find((c) => c.kind === 'package') ?? null;
    // The call that closed when the package started: the Pending payment call after a part payment, else the Package call.
    const startCall = (calls ?? []).find((c) => c.kind === 'pending_payment') ?? packageCall;
    const pkg = packageState(package_payments ?? [], r, startCall, amounts, fullView, package_plans);
    const booked = (presentation_bookings ?? []).find((b) => b.status === 'booked');
    const stages = [...(purchase_stages ?? [])].sort((a, b) => a.position - b.position);
    const tries = (purchase_payments ?? [])
      .map((l) => one(l.payments))
      .filter((p): p is RawTry => !!p)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    const last = tries.at(-1);
    const open = (calls ?? []).filter((c) => c.status === 'open').sort((a, b) => a.due_at.localeCompare(b.due_at))[0];
    return {
      ...r,
      test_name: names.test(r.test_code),
      client_name: one(linked)?.full_name ?? names.client({ client_id, phone: r.phone }),
      coordinator_name: names.coordinator(coordinator_id),
      not_interested: closed_reason === 'not_interested',
      tries: tries.length,
      last_tried_at: last?.created_at ?? r.created_at,
      last_try_failed: last?.status === 'failed',
      open_call: open ? { id: open.id, kind: callKind(open.kind), due_at: open.due_at } : null,
      assessment_progress: assessmentProgressOf(tries),
      presentation: booked
        ? { id: booked.id, counsellor_id: booked.counsellor_id, counsellor_name: names.coordinator(booked.counsellor_id), on_date: booked.on_date, start_time: booked.start_time, end_time: booked.end_time, marked_by_admin: booked.marked_by_admin, booked_at: booked.booked_at, booked_by_name: booked.booked_by_name, done_at: booked.done_at, done_by_name: booked.done_by_name, moves: [...(booked.presentation_booking_moves ?? [])].sort((a, b) => a.moved_at.localeCompare(b.moved_at)) }
        : null,
      can_book: r.status === 'paid' && !booked && stages.some((s) => s.stage === 'assessment' && s.status === 'done'),
      can_mark_presentation_admin:
        r.status === 'paid' && r.before_system && !booked && stages.some((s) => s.stage === 'assessment' && s.status === 'done'),
      package_call: packageCall ? { status: packageCall.status as 'open' | 'closed', outcome: packageCall.outcome, due_at: packageCall.due_at } : null,
      pkg,
      can_add_package_payment:
        r.status === 'paid' && !!booked?.done_at && !pkg.started && pkg.total_paise !== null && pkg.paid_paise < pkg.total_paise,
      stages,
      current_stage: currentStage(stages),
    };
  });
}

/** Runs the database's calls_sync(): makes the Payment calls that are due by the 30-minute rule. Never throws. */
export async function syncCalls(): Promise<void> {
  const { error } = await createAdminClient().rpc('calls_sync');
  if (error && error.code !== '42883') console.error('calls_sync failed:', error.message);
}

/** How many rows each tab has for this staff member. */
export async function purchaseTabCounts(): Promise<Record<PurchaseTab, number>> {
  const { profile } = await requireStaff();
  if (!canViewPurchases(profile.role)) return { unpaid: 0, paid: 0, all: 0 };
  const db = await createClient();
  const head = () => db.from('purchases').select('id', { count: 'exact', head: true });
  const [unpaid, paid] = await Promise.all([
    head().eq('kind', 'assessment').eq('status', 'not_paid').or(UNPAID_SHOWN),
    head().eq('kind', 'assessment').in('status', [...PURCHASE_STATUSES]),
  ]);
  if (unpaid.error?.code === '42P01' || paid.error?.code === '42P01') return { unpaid: 0, paid: 0, all: 0 };
  const u = unpaid.count ?? 0;
  const p = paid.count ?? 0;
  return { unpaid: u, paid: p, all: u + p };
}

/**
 * One page of a tab, newest first. Unpaid: payment attempts, by first try. Paid: purchases, by paid time.
 * All: both, by first try.
 */
export async function listPurchases(tab: PurchaseTab, page: number): Promise<{ rows: PurchaseRow[]; total: number }> {
  const { profile } = await requireStaff();
  if (!canViewPurchases(profile.role)) return { rows: [], total: 0 };
  // The names and amounts every row needs travel together with the rows.
  preload(staffNames(), questionnaireNames(), packageAmounts());
  const db = await createClient();
  const from = (page - 1) * PURCHASE_PAGE_SIZE;
  // Assessment purchases only: Package purchases are not part of these tabs (super admins: listPackagePurchases).
  let q = db.from('purchases').select(COLUMNS, { count: 'exact' }).eq('kind', 'assessment');
  if (tab === 'unpaid') {
    q = q.eq('status', 'not_paid').or(UNPAID_SHOWN).order('created_at', { ascending: false });
  } else if (tab === 'paid') {
    q = q
      .in('status', [...PURCHASE_STATUSES])
      .order('paid_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false });
  } else {
    q = q.or(SHOWN).order('created_at', { ascending: false });
  }
  const { data, error, count } = await q.order('id').range(from, from + PURCHASE_PAGE_SIZE - 1);
  if (error) {
    if (error.code === '42P01') return { rows: [], total: 0 };
    throw new Error(`Could not read purchases: ${error.message}`);
  }
  return { rows: await withNames(db, (data ?? []) as unknown as RawPurchase[], profile.role === 'super_admin'), total: count ?? 0 };
}

/** The address filter for one client's rows: linked to the client, or not linked yet and made with the client's number. */
export function clientRowsFilter(client: { id: string; phone: string }): string {
  // Purchases hold the number as +91…; an older client record may hold 91… or the 10 digits.
  const forms = [...new Set([client.phone, `+91${client.phone.slice(-10)}`])].map((p) => `"${p.replace(/"/g, '')}"`);
  return `client_id.eq.${client.id},and(client_id.is.null,phone.in.(${forms.join(',')}))`;
}

/**
 * One client's assessment rows, newest first: purchases, open tries and tries closed as Not interested (the same rows
 * as the All tab). RLS decides: a coordinator gets rows only for their own clients.
 */
export async function listClientPurchases(client: { id: string; phone: string }): Promise<PurchaseRow[]> {
  const { profile } = await requireStaff();
  if (!canViewPurchases(profile.role)) return [];
  preload(staffNames(), questionnaireNames(), packageAmounts());
  const db = await createClient();
  const { data, error } = await db
    .from('purchases')
    .select(COLUMNS)
    .eq('kind', 'assessment')
    .or(SHOWN)
    .or(clientRowsFilter(client))
    .order('created_at', { ascending: false })
    .order('id')
    .limit(100);
  if (error) {
    if (error.code === '42P01') return [];
    throw new Error(`Could not read the client's purchases: ${error.message}`);
  }
  return withNames(db, (data ?? []) as unknown as RawPurchase[], profile.role === 'super_admin');
}

/**
 * One row with its journey, payments (tries) and calls with their history, or null when it does not exist, is a
 * replaced attempt, or is not the staff member's.
 */
export async function getPurchase(id: string): Promise<PurchaseDetail | null> {
  const { profile } = await requireStaff();
  if (!canViewPurchases(profile.role)) return null;
  return readPurchaseDetail(await createClient(), id, profile.role === 'super_admin');
}

/**
 * The reads behind getPurchase(). `db` is the staff member's own session (RLS decides), or the service role for Team
 * follow-ups, which first checks that the row is behind one of the PC's own open tasks. `fullView`: every package payment.
 */
export async function readPurchaseDetail(db: Db, id: string, fullView: boolean): Promise<PurchaseDetail | null> {
  // The names and amounts the row needs travel together with it.
  preload(staffNames(), questionnaireNames(), packageAmounts());
  // The row, its payments and its calls are read at the same time (all by id; RLS decides what this staff member
  // sees, so a row they may not see returns nothing and its payments / calls are not used).
  const [{ data }, { data: links }, { data: callData }, { data: blocked }] = await Promise.all([
    db.from('purchases').select(COLUMNS).eq('id', id).eq('kind', 'assessment').or(SHOWN).maybeSingle(),
    db
      .from('purchase_payments')
      .select(
        'accounts_check, extra_paid_at, payments(id, provider, status, refund_status, method, amount_paise, currency, paid_at, created_at, reference, provider_order_id, provider_payment_id, proof_url, recorded_by, attempts(started_at, completed_at))'
      )
      .eq('purchase_id', id),
    db
      .from('calls')
      .select('id, kind, status, outcome, created_at, due_at, closed_at, closed_note, call_logs(id, at, entry, choice, reason, note, follow_up_at, event, by_name)')
      .eq('purchase_id', id),
    // Empty (an error, not thrown) before the migration 20261123000000.
    db.from('purchase_blocked_tries').select('at, signed_in').eq('purchase_id', id),
  ]);
  if (!data) return null;
  type RawPayment = Omit<PurchasePayment, 'recorded_by_name' | 'accounts_check' | 'attempt' | 'extra_paid'> & {
    recorded_by: string | null;
    attempts: One<{ started_at: string | null; completed_at: string | null }>;
  };
  type RawLink = { accounts_check: PurchasePayment['accounts_check']; extra_paid_at: string | null; payments: One<RawPayment> };
  type Link = { check: PurchasePayment['accounts_check']; extra: boolean; p: RawPayment };
  const raw = ((links ?? []) as unknown as RawLink[])
    .map((l) => ({ check: l.accounts_check, extra: !!l.extra_paid_at, p: one(l.payments) }))
    .filter((l): l is Link => !!l.p);

  // The row's names and the staff names of its payments (who recorded a manual payment).
  const [[row], staffName] = await Promise.all([withNames(db, [data as unknown as RawPurchase], fullView), staffNames()]);

  const payments = raw
    .map(({ check, extra, p: { recorded_by, attempts, ...p } }) => ({
      ...p,
      recorded_by_name: recorded_by ? staffName.get(recorded_by) ?? null : null,
      accounts_check: check,
      attempt: one(attempts),
      extra_paid: extra,
    }))
    .sort((a, b) => (b.paid_at ?? b.created_at).localeCompare(a.paid_at ?? a.created_at));

  type RawCall = Omit<CallRow, 'logs' | 'prior_calls'> & { call_logs: CallLogRow[] | null };
  const calls = ((callData ?? []) as unknown as RawCall[])
    .map(({ call_logs, ...c }) => {
      const logs = [...(call_logs ?? [])].sort((a, b) => b.at.localeCompare(a.at));
      return { ...c, logs, prior_calls: logs.filter((l) => l.entry === 'call').length };
    })
    // Open first, then the newest.
    .sort((a, b) => (a.status === b.status ? b.created_at.localeCompare(a.created_at) : a.status === 'open' ? -1 : 1));
  const blocked_tries = ((blocked ?? []) as { at: string; signed_in: boolean }[]).sort((a, b) => a.at.localeCompare(b.at));
  return { ...row, payments, calls, blocked_tries };
}
