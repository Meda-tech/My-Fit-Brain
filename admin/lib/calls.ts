// Calls (step 2): the words and the small rules the screens show. No database access; the database makes,
// closes and checks calls (migration 20261120120000_calls.sql, call_mark()).

/** pending_payment (owner, 2026-11-25): after a package part payment below the start amount, ask the client when they
 * will pay the rest (migration 20261125000000_package_pending_payment_call.sql). */
export type CoordinatorCallKind = 'payment' | 'assessment' | 'booking' | 'package' | 'pending_payment';
/**
 * CRM calls (CRM sessions step 2, owner 2026-11-28; migration 20261128100000_crm_calls.sql), on a Package purchase:
 * welcome (package started → book Session 1) · reminder (one per booked session) · session_booking (a session is done,
 * the next one is paid) · instalment (a session is done, the next one is not paid yet) · final_feedback (the last
 * session is done: take its feedback; Session feedback, 2026-11-30, migration 20261130000000_session_feedback.sql).
 */
export type CrmCallKind = 'welcome' | 'reminder' | 'session_booking' | 'instalment' | 'final_feedback';
export type CallKind = CoordinatorCallKind | CrmCallKind;

export const COORDINATOR_CALL_KINDS: readonly CoordinatorCallKind[] = ['payment', 'assessment', 'booking', 'package', 'pending_payment'];
export const CRM_CALL_KINDS: readonly CrmCallKind[] = ['welcome', 'reminder', 'session_booking', 'instalment', 'final_feedback'];
export function isCrmCallKind(kind: string): kind is CrmCallKind {
  return (CRM_CALL_KINDS as readonly string[]).includes(kind);
}
/**
 * The database keeps one call per purchase and kind, so a per-session CRM call carries its session in the stored kind
 * ("reminder_3"). Every screen works with the plain kind: this strips the number.
 */
export function callKind(stored: string): CallKind {
  return stored.replace(/_\d+$/, '') as CallKind;
}
/**
 * Mark as call done (owner, 2026-11-23, migration 20261123400000_call_choices.sql): talked · not_picked ·
 * not_interested. done, call_later and agreed ("Client agreed – will pay") are no longer choices; they stay in older
 * call history and are shown with their old words.
 */
export type CallChoice = 'talked' | 'not_picked' | 'not_interested' | 'done' | 'call_later' | 'agreed' | 'confirmed';
export type CallReason = 'too_costly' | 'not_now' | 'wrong_number' | 'other';
export type CallEvent =
  | 'created'
  | 'new_try'
  | 'try_failed'
  | 'paid'
  | 'assessment_completed'
  | 'ended'
  | 'reopened'
  | 'presentation_booked'
  | 'booking_cancelled'
  | 'package_paid'
  | 'package_payment_failed'
  | 'package_payment_not_completed'
  | 'package_refund_needed'
  | 'not_needed'
  | 'package_part_paid'
  | 'package_started'
  | 'session_booked'
  | 'session_done'
  | 'session_rescheduled'
  | 'feedback_received';
export type CallOutcome =
  | 'done'
  | 'not_interested'
  | 'paid'
  | 'assessment_completed'
  | 'ended'
  | 'before_go_live'
  | 'booked'
  | 'package_paid'
  | 'not_needed'
  | 'package_started'
  | 'part_paid'
  | 'session_booked'
  | 'session_done'
  | 'feedback_received';

export const CALL_KIND_LABELS: Record<CallKind, string> = {
  payment: 'Payment call',
  assessment: 'Assessment call',
  booking: 'Booking call',
  package: 'Package call',
  pending_payment: 'Pending payment call',
  welcome: 'Welcome call',
  reminder: 'Reminder call',
  session_booking: 'Session booking call',
  instalment: 'Instalment call',
  final_feedback: 'Final feedback call',
};

/**
 * The choices of "Mark as call done", the same on every call (Payment, Assessment, Booking, Package). There is no
 * Done: a call closes only by itself when the client does the step, or with Not interested.
 */
export const CALL_CHOICES: readonly CallChoice[] = ['talked', 'not_picked', 'not_interested'];
/** CRM calls have no Not interested (the client has already paid for the package). */
export const CRM_CALL_CHOICES: readonly CallChoice[] = ['talked', 'not_picked'];
export function callChoices(kind: CallKind): readonly CallChoice[] {
  return isCrmCallKind(kind) ? CRM_CALL_CHOICES : CALL_CHOICES;
}

export const CALL_CHOICE_LABELS: Record<CallChoice, string> = {
  talked: 'Talked to client',
  not_picked: 'Not picked / Call later',
  not_interested: 'Not interested',
  // Older call history only:
  done: 'Done',
  call_later: 'Call later',
  agreed: 'Client agreed – will pay',
  // Talked to client on a Reminder call: it closes the call (no follow-up).
  confirmed: 'Talked to client',
};

/** Not interested is possible only after this many earlier calls on the same call. */
export const CALLS_BEFORE_NOT_INTERESTED = 2;

export const CALL_REASONS: readonly CallReason[] = ['too_costly', 'not_now', 'wrong_number', 'other'];
export const CALL_REASON_LABELS: Record<CallReason, string> = {
  too_costly: 'Too costly',
  not_now: 'Not now',
  wrong_number: 'Wrong number',
  other: 'Other',
};

export const CALL_EVENT_LABELS: Record<CallEvent, string> = {
  created: 'Call created',
  new_try: 'New try on the pay page',
  try_failed: 'Tried again – failed',
  paid: 'Paid: call closed',
  assessment_completed: 'Assessment completed: call closed',
  ended: 'Refunded or cancelled: call closed',
  reopened: 'Call reopened',
  presentation_booked: 'Presentation booked',
  booking_cancelled: 'Booking cancelled',
  package_paid: 'Package paid: call closed',
  package_payment_failed: 'Package payment failed',
  package_payment_not_completed: 'Package payment started, not completed',
  package_refund_needed: 'Paid more than the remaining balance: refund needed',
  not_needed: 'Not needed: client already paid',
  package_part_paid: 'Package part payment received',
  package_started: 'Package started – with CRM',
  session_booked: 'Session booked: call closed',
  session_done: 'Session done: call closed',
  session_rescheduled: 'Session rescheduled: reminder moved',
  feedback_received: 'Feedback received: call closed',
};

export const CALL_OUTCOME_LABELS: Record<CallOutcome, string> = {
  done: 'Done',
  not_interested: 'Not interested',
  paid: 'Closed: paid',
  assessment_completed: 'Closed: assessment completed',
  ended: 'Closed: refunded or cancelled',
  before_go_live: 'Closed: paid more than 7 days before go-live',
  booked: 'Closed: presentation booked',
  package_paid: 'Package paid',
  not_needed: 'Not needed: client already paid',
  package_started: 'Package started – with CRM',
  part_paid: 'Part payment received',
  session_booked: 'Closed: session booked',
  session_done: 'Closed: session done',
  feedback_received: 'Feedback received',
};

export const CALL_NOTE_MAX = 2000;
/** "Within 2 working days" = 18 working hours (9:00–18:00). */
export const FOLLOW_UP_WORKING_HOURS = 18;
/** The Pending payment call (and the follow-up booked with a part payment): within 3 working days = 27 working hours. */
export const PENDING_FOLLOW_UP_WORKING_HOURS = 27;

/** How far ahead a follow-up may be booked on this call, in working hours, and the same in words. */
export function followUpLimit(kind: CallKind): { hours: number; text: string } {
  return kind === 'pending_payment'
    ? { hours: PENDING_FOLLOW_UP_WORKING_HOURS, text: 'within 3 working days' }
    : { hours: FOLLOW_UP_WORKING_HOURS, text: 'within 2 working days' };
}
export const NEEDS_EARLIER_CALL = 'At least 2 calls are needed first.';
/** Once any package amount is paid, only a super admin can mark the Package call Not interested (owner, 2026-11-24). */
export const PACKAGE_PAID_ADMIN_ONLY = 'A package payment is already received. Only an admin can mark Not interested.';

/**
 * These choices keep the call open and need a follow-up date and time (older ones included, for the history). On a
 * Reminder call and on the Final feedback call, Talked to client closes the call instead: no follow-up.
 */
export function needsFollowUp(choice: CallChoice, kind?: CallKind): boolean {
  if ((kind === 'reminder' || kind === 'final_feedback') && choice === 'talked') return false;
  return choice === 'talked' || choice === 'not_picked' || choice === 'call_later' || choice === 'agreed';
}
export const CRM_NO_NOT_INTERESTED = 'A CRM call cannot be marked Not interested.';
export const CRM_CALL_NOT_YOURS = "Only this client's CRM can mark this call.";

// --- India time (UTC+5:30, no daylight saving) and working hours ------------------------------------------

const IST_MS = 330 * 60 * 1000;
const HOUR_MS = 3600 * 1000;

/**
 * The same rule as the database's add_working_hours(): Mon–Sat 9:00–18:00 India time, Sunday off. A start outside
 * working time counts from the next opening (Fri 17:30 + 2 h = Sat 10:30).
 */
export function addWorkingHours(at: Date, hours: number): Date {
  let local = at.getTime() + IST_MS; // India wall clock, read with the UTC getters
  let left = Math.max(hours, 0) * HOUR_MS;
  for (;;) {
    const d = new Date(local);
    const day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    const open = day0 + 9 * HOUR_MS;
    const close = day0 + 18 * HOUR_MS;
    if (d.getUTCDay() === 0 || local >= close) {
      local = day0 + 24 * HOUR_MS + 9 * HOUR_MS;
      continue;
    }
    if (local < open) local = open;
    if (local + left <= close) return new Date(local + left - IST_MS);
    left -= close - local;
    local = day0 + 24 * HOUR_MS + 9 * HOUR_MS;
  }
}

/** Up to the next quarter hour (the time list has 15-minute steps). */
function nextQuarter(at: Date): Date {
  const q = 15 * 60 * 1000;
  return new Date(Math.ceil(at.getTime() / q) * q);
}

/** Quick follow-up "In 2 hours": 2 working hours from now, up to the next quarter hour. */
export function followUpIn2Hours(now: Date): Date {
  return nextQuarter(addWorkingHours(now, 2));
}

/** Quick follow-up "Tomorrow": the next working day (Monday after a Saturday) at the same time, next quarter hour. */
export function followUpTomorrow(now: Date): Date {
  let next = new Date(now.getTime() + 24 * HOUR_MS);
  if (new Date(next.getTime() + IST_MS).getUTCDay() === 0) next = new Date(next.getTime() + 24 * HOUR_MS);
  return nextQuarter(next);
}

/** "2026-11-21T10:30" (India time) for a datetime-local field. */
export function toIstInput(at: Date): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 16);
}

/** A datetime-local value read as India time; null when it is not a valid date and time. */
export function fromIstInput(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00+05:30`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function istDay(at: Date): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
}

/**
 * My tasks shows one list in due-time order (owner, 2026-11-20). The filter at the top: All · Late only (due time
 * passed) · Upcoming (not due yet).
 */
/** 'unmarked' (super admins only): presentations whose slot time passed but nobody marked done (step 5). */
export type TaskShow = 'all' | 'late' | 'upcoming' | 'unmarked';
export const TASK_SHOWS: readonly TaskShow[] = ['all', 'late', 'upcoming'];
export const TASK_SHOW_LABELS: Record<TaskShow, string> = {
  all: 'All',
  late: 'Late only',
  upcoming: 'Upcoming',
  unmarked: 'Presentations not marked done',
};

export function isTaskShow(v: unknown): v is TaskShow {
  return typeof v === 'string' && ([...TASK_SHOWS, 'unmarked'] as readonly string[]).includes(v);
}

export function isCallLate(dueAt: string, now: Date): boolean {
  return new Date(dueAt).getTime() < now.getTime();
}

/** "Today, 4:19 pm" · "Tomorrow, 9:49 am" · "Mon, 23 Nov, 10:00 am" (India time). */
export function dueLabel(dueAt: string, now: Date): string {
  const due = new Date(dueAt);
  const t = due.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  if (istDay(due) === istDay(now)) return `Today, ${t}`;
  if (istDay(due) === istDay(new Date(now.getTime() + 24 * HOUR_MS))) return `Tomorrow, ${t}`;
  const d = due.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  return `${d}, ${t}`;
}

// --- The one context line of a task -----------------------------------------------------------------------

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/** "2 tries, last 4:19 pm" (a date is added when the last try was not today); "· payment failed" when it failed. */
export function paymentContext(tries: number, lastTriedAt: string, lastFailed: boolean, now: Date): string {
  const when = istDay(new Date(lastTriedAt)) === istDay(now) ? time(lastTriedAt) : `${day(lastTriedAt)}, ${time(lastTriedAt)}`;
  return `${tries} ${tries === 1 ? 'try' : 'tries'}, last ${when}${lastFailed ? ' · payment failed' : ''}`;
}

export type AssessmentProgress = 'not_started' | 'in_progress' | 'completed';
const PROGRESS_TEXT: Record<AssessmentProgress, string> = {
  not_started: 'assessment not started',
  in_progress: 'assessment started, not finished',
  completed: 'assessment completed',
};

/** "Paid 19 Nov · assessment not started". */
export function assessmentContext(paidAt: string | null, progress: AssessmentProgress): string {
  return `${paidAt ? `Paid ${day(paidAt)}` : 'Paid'} · ${PROGRESS_TEXT[progress]}`;
}

/** The My tasks address for a coordinator filter and a show filter. */
export function tasksHref(coordinatorId: string, show: TaskShow, open?: string): string {
  const q = new URLSearchParams();
  if (coordinatorId) q.set('coordinator', coordinatorId);
  if (show !== 'all') q.set('show', show);
  if (open) q.set('open', open);
  return q.size ? `/tasks?${q}` : '/tasks';
}

/** "Assessment completed 20 Nov" (the Booking call's context line). */
export function bookingContext(completedAt: string | null): string {
  return completedAt ? `Assessment completed ${day(completedAt)}` : 'Assessment completed';
}

/** The choice as the screens show it: on a Package call, Done is "Client agreed" (owner, 2026-11-21). */
export function choiceLabel(kind: CallKind, choice: CallChoice): string {
  return kind === 'package' && choice === 'done' ? 'Client agreed' : CALL_CHOICE_LABELS[choice];
}

/** A closed call's result in words: on a Package call, done is "Client agreed". */
export function outcomeLabel(kind: CallKind, outcome: CallOutcome): string {
  return kind === 'package' && outcome === 'done' ? 'Client agreed' : CALL_OUTCOME_LABELS[outcome];
}

/**
 * The Package call's context line: "Presentation done 21 Nov by Test Counsellor"; once a part of the package is paid,
 * "Paid ₹4,000 of ₹10,000 to start" (owner, 2026-11-24).
 */
export function packageContext(doneAt: string | null, counsellorName: string | null, paid?: { paid_paise: number; start_paise: number } | null): string {
  if (paid && paid.paid_paise > 0) {
    const r = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
    return `Paid ${r(paid.paid_paise)} of ${r(paid.start_paise)} to start`;
  }
  return `Presentation done${doneAt ? ` ${day(doneAt)}` : ''}${counsellorName ? ` by ${counsellorName}` : ''}`;
}

/** The Pending payment call's context line: "Paid ₹1,000 of ₹10,000 · ₹9,000 pending". */
export function pendingPaymentContext(paidPaise: number, startPaise: number): string {
  const r = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
  return `Paid ${r(paidPaise)} of ${r(startPaise)} · ${r(Math.max(startPaise - paidPaise, 0))} pending`;
}

// --- CRM calls: the one context line of a task (CRM sessions step 2) ---------------------------------------------------

export interface CrmTaskContext {
  kind: CrmCallKind;
  session_no: number;
  paid_paise: number;
  total_paise: number;
  /** Still to pay before that session can be booked (0 = paid). */
  needed_paise: number;
  /** Reminder call: the session's slot, already in words ("Thu, 3 Dec 2026, 10:00–10:30 am"), and its counsellor. */
  slot: string | null;
  counsellor_name: string | null;
  /** When the last session was marked done. */
  last_done_at: string | null;
}

/**
 * "Paid ₹10,000 of ₹31,500 · book Session 1" · "Session 2 · Thu, 3 Dec 2026, 10:00–10:30 am · Preeti" ·
 * "Session 1 done 28 Nov · Session 2 is paid" · "₹5,000 needed for Session 2".
 */
export function crmTaskContext(t: CrmTaskContext): string {
  const r = (paise: number) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;
  const done = t.last_done_at ? `Session ${t.session_no - 1} done ${day(t.last_done_at)} · ` : '';
  switch (t.kind) {
    case 'welcome':
      return `Paid ${r(t.paid_paise)} of ${r(t.total_paise)} · book Session 1`;
    case 'reminder':
      return `Session ${t.session_no}${t.slot ? ` · ${t.slot}` : ''}${t.counsellor_name ? ` · ${t.counsellor_name}` : ''}`;
    case 'session_booking':
      return `${done}Session ${t.session_no} is paid`;
    case 'final_feedback':
      return `All ${t.session_no} sessions done · take the Session ${t.session_no} feedback`;
    default:
      return t.needed_paise > 0 ? `${done}${r(t.needed_paise)} needed for Session ${t.session_no}` : `${done}Session ${t.session_no} is paid now: book it`;
  }
}
