import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import {
  CALL_NOTE_MAX,
  COORDINATOR_CALL_KINDS,
  CRM_CALL_NOT_YOURS,
  CRM_NO_NOT_INTERESTED,
  callChoices,
  callKind,
  crmTaskContext,
  CALL_REASONS,
  assessmentContext,
  bookingContext,
  packageContext,
  pendingPaymentContext,
  followUpLimit,
  fromIstInput,
  needsFollowUp,
  paymentContext,
  type AssessmentProgress,
  type CallChoice,
  type CallKind,
  type CallReason,
  type CrmCallKind,
} from '../calls';
import { presentationLabel } from '../booking';
import { FEEDBACK_DB_MESSAGES, FEEDBACK_FIRST_PATTERN, checkFeedback, feedbackFirstMessage, feedbackSessionOf } from '../feedback';
import { isCrm } from '../roles';
import { canViewPurchases, nameLookup, packageAmounts, packageState, type RawPackagePayment } from './purchases';

// Calls (step 2): My tasks and Mark as call done. Reads use the staff session (RLS: super admins all calls, a
// coordinator the calls of their own clients). The one write goes through call_mark() in the database, which
// checks every rule again.

export interface TaskRow {
  call_id: string;
  kind: CallKind;
  due_at: string;
  purchase_id: string;
  client_name: string | null;
  phone: string;
  test_code: string;
  test_name: string;
  context: string;
  coordinator_name: string | null;
  /** Earlier "Mark as call done" entries on this call (Not interested needs at least 2). */
  prior_calls: number;
  /** A Booking call whose presentation can be booked now. */
  can_book: boolean;
  /** A Package or Pending payment call with a package amount already paid: Not interested is for super admins only. */
  package_part_paid: boolean;
}

type One<T> = T | T[] | null;
const one = <T>(v: One<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v);

interface TaskPurchase {
  test_code: string;
  phone: string;
  client_id: string | null;
  coordinator_id: string | null;
  paid_at: string | null;
  purchase_payments: { payments: One<{ created_at: string; status: string; attempt_id: string | null }> }[] | null;
  status: string;
  purchase_stages: { stage: string; done_at: string | null }[] | null;
  presentation_bookings: { status: string; done_at: string | null; counsellor_id: string }[] | null;
  amount_paise: number;
  package_payments: RawPackagePayment[] | null;
}

interface RawTask {
  id: string;
  kind: CallKind;
  due_at: string;
  purchase_id: string;
  call_logs: { entry: string }[] | null;
  purchases: One<TaskPurchase>;
}

/** Open calls, one list by due time (late ones first). Super admins may filter by coordinator. */
export async function listTasks(opts: { coordinatorId?: string | null }): Promise<TaskRow[]> {
  const { profile } = await requireStaff();
  if (!canViewPurchases(profile.role)) return [];
  const db = await createClient();
  const now = new Date();
  let q = db
    .from('calls')
    .select(
      'id, kind, due_at, purchase_id, call_logs(entry), ' +
        'purchases!inner(test_code, phone, client_id, coordinator_id, paid_at, status, amount_paise, purchase_payments(payments(created_at, status, attempt_id)), ' +
        'purchase_stages(stage, done_at), presentation_bookings(status, done_at, counsellor_id), ' +
        'package_payments!package_payments_purchase_id_fkey(id, amount_paise, paid_at, provider, method, status, refund_status, counted_at, after_handover, package_purchase_id, reference, proof_url, recorded_by_name, accounts_check, price_paise, advance_paise))'
    )
    .eq('status', 'open')
    // The coordinators' calls only: CRM calls (on Package purchases) are listed by listCrmTasks().
    .in('kind', [...COORDINATOR_CALL_KINDS]);
  if (profile.role === 'super_admin' && opts.coordinatorId) q = q.eq('purchases.coordinator_id', opts.coordinatorId);
  const { data, error } = await q.order('due_at').limit(500);
  if (error) {
    if (error.code === '42P01') return [];
    throw new Error(`Could not read tasks: ${error.message}`);
  }

  const raw = ((data ?? []) as unknown as RawTask[])
    .map((t) => ({ t, p: one(t.purchases) }))
    .filter((x): x is { t: RawTask; p: TaskPurchase } => !!x.p);
  const counsellorIds = raw.flatMap(({ p }) => (p.presentation_bookings ?? []).filter((b) => b.status === 'booked').map((b) => b.counsellor_id));
  // The names and how far each client got with the assessment (only ids of rows the staff member may see), at
  // the same time.
  const attemptIds = [
    ...new Set(
      raw.flatMap(({ p }) => (p.purchase_payments ?? []).map((l) => one(l.payments)?.attempt_id).filter((v): v is string => !!v))
    ),
  ];
  const [names, { data: attempts }, amounts] = await Promise.all([
    nameLookup(db, raw.map(({ p }) => p), counsellorIds),
    attemptIds.length ? createAdminClient().from('attempts').select('id, status').in('id', attemptIds) : Promise.resolve({ data: [] }),
    packageAmounts(),
  ]);
  const attemptStatus = new Map(((attempts ?? []) as { id: string; status: string }[]).map((a) => [a.id, a.status]));

  return raw.map(({ t, p }) => {
    const tries = (p.purchase_payments ?? [])
      .map((l) => one(l.payments))
      .filter((x): x is { created_at: string; status: string; attempt_id: string | null } => !!x)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    let context: string;
    // An open Package call: what is paid so far for the package (every payment is before the handover here).
    const pkg = t.kind === 'package' || t.kind === 'pending_payment' ? packageState(p.package_payments ?? [], p, null, amounts, true) : null;
    if (t.kind === 'payment') {
      const last = tries.at(-1);
      context = paymentContext(tries.length, last?.created_at ?? t.due_at, last?.status === 'failed', now);
    } else if (t.kind === 'booking') {
      context = bookingContext((p.purchase_stages ?? []).find((s) => s.stage === 'assessment')?.done_at ?? null);
    } else if (t.kind === 'pending_payment') {
      context = pkg && pkg.start_paise !== null ? pendingPaymentContext(pkg.paid_paise, pkg.start_paise) : 'Part payment received';
    } else if (t.kind === 'package') {
      const done = (p.purchase_stages ?? []).find((s) => s.stage === 'report_presentation')?.done_at ?? null;
      const booked = (p.presentation_bookings ?? []).find((b) => b.status === 'booked');
      context = packageContext(
        done,
        booked ? names.coordinator(booked.counsellor_id) : null,
        pkg && pkg.start_paise !== null ? { paid_paise: pkg.paid_paise, start_paise: pkg.start_paise } : null
      );
    } else {
      const statuses = tries.map((x) => (x.attempt_id ? attemptStatus.get(x.attempt_id) : undefined));
      const progress: AssessmentProgress = statuses.includes('completed')
        ? 'completed'
        : statuses.includes('in_progress')
          ? 'in_progress'
          : 'not_started';
      context = assessmentContext(p.paid_at, progress);
    }
    return {
      call_id: t.id,
      kind: t.kind,
      due_at: t.due_at,
      purchase_id: t.purchase_id,
      client_name: names.client(p),
      phone: p.phone,
      test_code: p.test_code,
      test_name: names.test(p.test_code),
      context,
      coordinator_name: names.coordinator(p.coordinator_id),
      prior_calls: (t.call_logs ?? []).filter((l) => l.entry === 'call').length,
      can_book:
        t.kind === 'booking' &&
        p.status === 'paid' &&
        !(p.presentation_bookings ?? []).some((b) => b.status === 'booked') &&
        (p.purchase_stages ?? []).some((s) => s.stage === 'assessment' && !!s.done_at),
      package_part_paid: !!pkg && pkg.paid_paise > 0,
    };
  });
}

/** An open CRM call as My tasks shows it (CRM sessions step 2): on a Package purchase, for the client's CRM. */
export interface CrmTaskRow {
  call_id: string;
  kind: CrmCallKind;
  session_no: number;
  due_at: string;
  /** The Package purchase (opens /crm) and its assessment purchase (package payments are added against it). */
  package_id: string;
  parent_purchase_id: string;
  client_name: string | null;
  phone: string;
  crm_id: string | null;
  crm_name: string | null;
  prior_calls: number;
  context: string;
  paid_paise: number;
  total_paise: number;
  needed_paise: number;
  /** Welcome, Session booking and Instalment calls: the next session can be booked now. */
  can_book: boolean;
  /** Reminder call: the booked session and its slot in words. */
  session_id: string | null;
  slot: string | null;
}

/**
 * Open CRM calls that show now, soonest due first. Read with the signed-in staff member's own session: the database
 * (crm_tasks()) returns a CRM only the calls of their own clients, a super admin all. Super admins may filter by CRM.
 */
export async function listCrmTasks(opts: { crmId?: string | null } = {}): Promise<CrmTaskRow[]> {
  const { profile } = await requireStaff();
  if (profile.role !== 'super_admin' && !isCrm(profile.role)) return [];
  const db = await createClient();
  const { data, error } = await db.rpc('crm_tasks');
  if (error) {
    // Before the migration 20261128100000 the function does not exist: no CRM tasks.
    if (error.code === '42883' || error.code === 'PGRST202') return [];
    throw new Error(`Could not read CRM tasks: ${error.message}`);
  }
  type Raw = Omit<CrmTaskRow, 'context' | 'slot' | 'kind'> & {
    kind: string;
    counsellor_name: string | null;
    on_date: string | null;
    start_time: string | null;
    end_time: string | null;
    last_done_at: string | null;
  };
  return ((data ?? []) as Raw[])
    .filter((r) => !opts.crmId || r.crm_id === opts.crmId)
    .map(({ counsellor_name, on_date, start_time, end_time, last_done_at, ...r }) => {
      const kind = callKind(r.kind) as CrmCallKind;
      const slot = on_date && start_time ? presentationLabel(on_date, start_time, end_time) : null;
      return {
        ...r,
        kind,
        slot,
        context: crmTaskContext({ kind, session_no: r.session_no, paid_paise: r.paid_paise, total_paise: r.total_paise, needed_paise: r.needed_paise, slot, counsellor_name, last_done_at }),
      };
    });
}

/** Active coordinators, for the super admin's filter. */
export async function listCoordinators(): Promise<{ id: string; full_name: string }[]> {
  const { profile } = await requireStaff();
  if (profile.role !== 'super_admin') return [];
  const { data } = await createAdminClient()
    .from('profiles')
    .select('id, full_name')
    .eq('role', 'coordinator')
    .order('full_name');
  return (data ?? []) as { id: string; full_name: string }[];
}

/** Coordinators and CRM staff, for the super admin's filter in My tasks (whose calls). */
export async function listCallStaff(): Promise<{ id: string; full_name: string; role: 'coordinator' | 'crm' }[]> {
  const { profile } = await requireStaff();
  if (profile.role !== 'super_admin') return [];
  const { data } = await createAdminClient().from('profiles').select('id, full_name, role').in('role', ['coordinator', 'crm']).order('full_name');
  return (data ?? []) as { id: string; full_name: string; role: 'coordinator' | 'crm' }[];
}

export interface MarkCallInput {
  callId: string;
  choice: string;
  reason?: string | null;
  note?: string | null;
  /** datetime-local value, India time. */
  followUp?: string | null;
  /**
   * Talked to client on a Session booking, Instalment or Final feedback call whose session has no feedback yet: the
   * "Session N feedback" form (rating 1–5 and at least 20 characters). Saved together with the call, or not at all.
   */
  rating?: number | null;
  feedback?: string | null;
}

// Messages from call_mark() that are written for staff and shown as they are.
const DB_MESSAGES = [
  'This call was not found.',
  'This call is already closed.',
  'Choose what happened on the call.',
  'The note is too long (2,000 characters at most).',
  'Pick a follow-up date and time within 2 working days.',
  'Pick a follow-up date and time within 3 working days.',
  'At least 2 calls are needed first.',
  'Choose a reason.',
  'A package payment is already received. Only an admin can mark Not interested.',
  CRM_NO_NOT_INTERESTED,
  CRM_CALL_NOT_YOURS,
  ...FEEDBACK_DB_MESSAGES,
];

/**
 * Mark as call done. Coordinators only on their own clients' calls, a CRM only on the CRM calls of their own clients
 * (both: RLS read first), super admins on all.
 */
export async function markCall(input: MarkCallInput): Promise<{ success: boolean; error?: string }> {
  const { profile } = await requireStaff();
  if (!canViewPurchases(profile.role) && !isCrm(profile.role)) return { success: false, error: 'Only coordinators, CRM and super admins can mark calls.' };

  const db = await createClient();
  const { data: call } = await db.from('calls').select('id, status, kind, session_no').eq('id', input.callId).maybeSingle();
  if (!call) return { success: false, error: 'This call was not found.' };
  if (call.status !== 'open') return { success: false, error: 'This call is already closed.' };

  const kind = callKind(call.kind as string);
  const allowed = callChoices(kind) as readonly string[];
  if (input.choice === 'not_interested' && !allowed.includes(input.choice)) return { success: false, error: CRM_NO_NOT_INTERESTED };
  if (!allowed.includes(input.choice)) return { success: false, error: 'Choose what happened on the call.' };
  const choice = input.choice as CallChoice;
  const note = (input.note ?? '').trim();
  if (note.length > CALL_NOTE_MAX) return { success: false, error: 'The note is too long (2,000 characters at most).' };

  let followUp: Date | null = null;
  if (needsFollowUp(choice, kind)) {
    followUp = input.followUp ? fromIstInput(input.followUp) : null;
    if (!followUp) return { success: false, error: `Pick a follow-up date and time ${followUpLimit(kind).text}.` };
  }
  let reason: CallReason | null = null;
  if (choice === 'not_interested') {
    if (!(CALL_REASONS as readonly string[]).includes(input.reason ?? '')) return { success: false, error: 'Choose a reason.' };
    reason = input.reason as CallReason;
  }

  // The feedback form, when it came with Talked to client on a call that takes feedback.
  let withFeedback: { rating: number; feedback: string } | null = null;
  const feedbackNo = feedbackSessionOf(kind, Number((call as { session_no: number | null }).session_no ?? 0));
  if (choice === 'talked' && feedbackNo !== null && (input.rating != null || (input.feedback ?? '').trim() !== '')) {
    const checked = checkFeedback(input.rating, input.feedback);
    if (!checked.ok) return { success: false, error: checked.error };
    withFeedback = { rating: checked.rating, feedback: checked.feedback };
  }

  const args = {
    p_call: input.callId,
    p_by: profile.id,
    p_choice: choice,
    p_reason: reason,
    p_note: note || null,
    p_follow_up: followUp ? followUp.toISOString() : null,
  };
  const { error } = withFeedback
    ? await createAdminClient().rpc('call_mark_with_feedback', { ...args, p_rating: withFeedback.rating, p_feedback: withFeedback.feedback })
    : await createAdminClient().rpc('call_mark', args);
  if (error) {
    // "Save the Session N feedback first.": Talked to client came without the form.
    if (FEEDBACK_FIRST_PATTERN.test(error.message)) return { success: false, error: feedbackFirstMessage(feedbackNo ?? 1) };
    const known = DB_MESSAGES.find((m) => error.message.includes(m));
    if (!known) console.error('call_mark failed:', error.message);
    return { success: false, error: known ?? 'The call could not be saved. Please try again.' };
  }
  return { success: true };
}
