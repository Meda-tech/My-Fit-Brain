// Words and small text helpers of the analysis connector. Pure: no database, no Next.js.
// The answers use the same words as the screens (stages, call names, roles), so a senior reads what the team reads.

import { presentationLabel } from '../booking';
import { CALL_CHOICE_LABELS, CALL_KIND_LABELS, CALL_OUTCOME_LABELS, CALL_REASON_LABELS, type CallChoice, type CallKind, type CallOutcome, type CallReason } from '../calls';
import { WORKING_DAY_MINUTES } from '../follow-ups';
import { OFFLINE_METHOD_LABELS, type OfflineMethod } from '../offline-payments';
import { PACKAGE_STARTED_LABEL, rupees } from '../package';
import { JOURNEY_STAGE_LABELS } from '../purchases';
import { ROLE_LABELS } from '../roles';
import type { StaffRole } from '../options';

export { rupees };

// --- Stages (analysis.purchases.stage_now; the same decision as stageText() on the Purchases screen) ---------------

export const STAGES_NOW = [
  'payment',
  'assessment_not_started',
  'assessment_started',
  'presentation_booking',
  'report_presentation',
  'package_call',
  'package_started',
  'all_done',
  'before_system',
  'none',
] as const;
export type StageNow = (typeof STAGES_NOW)[number];

export const STAGE_NOW_LABELS: Record<StageNow, string> = {
  payment: JOURNEY_STAGE_LABELS.payment,
  assessment_not_started: 'Assessment not started',
  assessment_started: 'Assessment started',
  presentation_booking: JOURNEY_STAGE_LABELS.presentation_booking,
  report_presentation: JOURNEY_STAGE_LABELS.report_presentation,
  package_call: JOURNEY_STAGE_LABELS.package_call,
  package_started: PACKAGE_STARTED_LABEL,
  all_done: 'All done',
  before_system: 'Before the system',
  none: 'Refunded or cancelled',
};

export function stageLabel(stage: string | null): string {
  return STAGE_NOW_LABELS[stage as StageNow] ?? stage ?? '—';
}

export const PURCHASE_STATUS_WORDS: Record<string, string> = {
  paid: 'Paid',
  not_paid: 'Not paid',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
};

// --- Calls ------------------------------------------------------------------------------------------------------------

/** analysis.calls.response: what happened by the call's first due time. */
export const RESPONSES = ['called_on_time', 'called_late', 'closed_before_due', 'closed_after_due', 'open_overdue', 'open_not_due', 'no_call_due'] as const;
export type CallResponse = (typeof RESPONSES)[number];

export const RESPONSE_LABELS: Record<CallResponse, string> = {
  called_on_time: 'Called on time',
  called_late: 'Called late',
  closed_before_due: 'No call needed (the client did the step first)',
  closed_after_due: 'Never called (closed later by itself)',
  open_overdue: 'Not called yet, overdue',
  open_not_due: 'Not due yet',
  no_call_due: 'No call was due',
};

export const TEAMS = ['coordinator', 'crm', 'counsellor'] as const;
export type Team = (typeof TEAMS)[number];
export const TEAM_LABELS: Record<Team, string> = { coordinator: 'Coordinators', crm: 'CRM', counsellor: 'Counsellors' };

/** "Payment call" · "Reminder call · Session 3" · "Report presentation" · "Session 3". */
export function taskLabel(kind: string, sessionNo: number | null, team: string): string {
  if (kind === 'presentation') return 'Report presentation';
  if (kind === 'session') return sessionNo ? `Session ${sessionNo}` : 'Session';
  const label = CALL_KIND_LABELS[kind as CallKind] ?? 'Call';
  return team === 'crm' && sessionNo && kind !== 'welcome' ? `${label} · Session ${sessionNo}` : label;
}

export function callKindLabel(kind: string): string {
  return CALL_KIND_LABELS[kind as CallKind] ?? kind;
}

export function choiceLabel(choice: string | null): string {
  return choice ? (CALL_CHOICE_LABELS[choice as CallChoice] ?? choice) : '—';
}

export function roleLabel(role: string): string {
  return ROLE_LABELS[role as StaffRole] ?? role;
}

// --- Clients: a name and the last 4 digits, never more ---------------------------------------------------------------

/** "Asha Rao (mobile ending 4521)" · "Not registered (mobile ending 4521)". */
export function clientLabel(name: string | null, ending: string | null): string {
  const tail = ending ? ` (mobile ending ${ending})` : '';
  return `${name?.trim() || 'Not registered'}${tail}`;
}

// --- Staff by name ----------------------------------------------------------------------------------------------------

export interface StaffName {
  staff_id: string;
  name: string;
  role: string;
  is_active: boolean;
}

export type StaffMatch = { ok: true; staff: StaffName } | { ok: false; error: string };

/**
 * The staff member a question names ("Reetu", "reetu sharma"). The whole name first, then a part of it; active staff
 * win over inactive ones. Nobody or more than one: an answer that says who is in the team.
 */
export function matchStaff(all: StaffName[], text: string): StaffMatch {
  const wanted = text.trim().toLowerCase().replace(/\s+/g, ' ');
  const team = () => all.filter((s) => s.is_active).map((s) => `${s.name} (${roleLabel(s.role)})`).join(', ') || 'nobody';
  if (!wanted) return { ok: false, error: `Say which staff member. The team: ${team()}.` };
  const lower = (s: StaffName) => s.name.trim().toLowerCase().replace(/\s+/g, ' ');
  const pick = (list: StaffName[]): StaffName[] => {
    const active = list.filter((s) => s.is_active);
    return active.length > 0 ? active : list;
  };
  const exact = pick(all.filter((s) => lower(s) === wanted));
  const found = exact.length > 0 ? exact : pick(all.filter((s) => lower(s).includes(wanted)));
  if (found.length === 1) return { ok: true, staff: found[0] };
  if (found.length === 0) return { ok: false, error: `No staff member is called "${text.trim()}". The team: ${team()}.` };
  return { ok: false, error: `More than one staff member matches "${text.trim()}": ${found.map((s) => `${s.name} (${roleLabel(s.role)})`).join(', ')}. Say which one.` };
}

// --- Text ---------------------------------------------------------------------------------------------------------------

/** "3 of 4 (75%)" · "0 of 0". */
export function share(part: number, whole: number): string {
  return whole > 0 ? `${part} of ${whole} (${Math.round((part / whole) * 100)}%)` : `${part} of ${whole}`;
}

/** "1 call" · "3 calls". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function cell(value: string | number | null | undefined): string {
  return String(value ?? '—').replace(/\|/g, '/').replace(/\s*\n\s*/g, ' ');
}

/** A small table in Markdown, which every chat app shows well. */
export function table(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const line = (cells: (string | number | null | undefined)[]) => `| ${cells.map(cell).join(' | ')} |`;
  return [line(headers), `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(line)].join('\n');
}

/** Joins the parts of an answer with an empty line between them; empty parts are left out. */
export function answer(...parts: (string | null | undefined | false)[]): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.trim() !== '').join('\n\n');
}

/** Said under a list that was cut short. `narrower` = how this list can be made shorter, in the tool's own inputs. */
export function moreNote(shown: number, total: number, narrower = 'a person, a stage or a shorter period'): string | null {
  return total > shown ? `Showing the first ${shown} of ${total}. To see the rest, ask for a narrower list (${narrower}) or a higher "limit".` : null;
}

/** Said under one page of a long list: which rows these are and how to get the next ones. */
export function pageNote(shown: number, total: number, page: number, limit: number): string | null {
  if (total <= shown && page === 1) return null;
  if (shown === 0) return `There is no page ${page}: the list has ${total} ${total === 1 ? 'row' : 'rows'}.`;
  const first = (page - 1) * limit + 1;
  const last = first + shown - 1;
  return last < total
    ? `Showing rows ${first} to ${last} of ${total}. For the next rows ask again with "page": ${page + 1} (same inputs).`
    : `Showing rows ${first} to ${last} of ${total} (the last page).`;
}

/** "75%" · "—" when there is nothing to divide by. */
export function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '—';
}

/** The middle value of a list (the "usual" one); null for an empty list. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A stretch of clock time in words: "under 1 hour" · "5 hours" · "3 days". */
export function spanText(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const hours = ms / 3_600_000;
  if (hours < 1) return 'under 1 hour';
  if (hours < 36) return count(Math.round(hours), 'hour');
  return count(Math.round(hours / 24), 'day');
}

/** A stretch of WORKING time in words: "25 min" · "3 h" · "2 working days". */
export function workingSpan(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '—';
  const m = Math.round(minutes);
  if (m < 1) return 'under 1 min';
  if (m < 60) return `${m} min`;
  if (m < WORKING_DAY_MINUTES) return `${Math.floor(m / 60)} h`;
  const days = Math.floor(m / WORKING_DAY_MINUTES);
  return `${days} working ${days === 1 ? 'day' : 'days'}`;
}

// --- More words of the screens ----------------------------------------------------------------------------------------

/** The fixed reason chosen with Not interested. */
export function reasonLabel(reason: string | null): string {
  return reason ? (CALL_REASON_LABELS[reason as CallReason] ?? reason) : '—';
}

/** How a call closed, in the words of the call history. */
export function outcomeText(kind: string, outcome: string | null): string {
  if (!outcome) return '—';
  if (kind === 'package' && outcome === 'done') return 'Client agreed';
  return CALL_OUTCOME_LABELS[outcome as CallOutcome] ?? outcome;
}

/** The same after the word "closed": "assessment completed", not "Closed: assessment completed". */
export function closedHow(kind: string, outcome: string | null): string {
  return outcomeText(kind, outcome).replace(/^Closed: /, '');
}

/** analysis.*_payments.payment_state, in the words of the Payments page. */
export const PAYMENT_STATES = ['paid', 'not_paid', 'failed', 'refund_needed', 'refunded', 'cancelled'] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];
export const PAYMENT_STATE_LABELS: Record<PaymentState, string> = {
  paid: 'Paid',
  not_paid: 'Not paid',
  failed: 'Payment failed',
  refund_needed: 'Refund needed',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
};
export function paymentStateLabel(state: string): string {
  return PAYMENT_STATE_LABELS[state as PaymentState] ?? state;
}

/** "Razorpay" · "Manual · UPI" · "Manual · Bank transfer" (the Method column of the Payments page). */
export function methodText(manual: boolean, method: string | null): string {
  if (!manual) return 'Razorpay';
  return `Manual · ${OFFLINE_METHOD_LABELS[method as OfflineMethod] ?? 'Other'}`;
}

/** analysis.purchases.assessment_state, in the words of the Payments page. */
export const ASSESSMENT_STATE_LABELS: Record<string, string> = {
  not_logged_in: 'Not logged in',
  not_started: 'Not started',
  in_progress: 'In progress',
  completed: 'Completed',
};

/** The state of a report presentation or a session. */
export const SLOT_STATES = ['upcoming', 'done', 'not_marked_done', 'cancelled'] as const;
export type SlotState = (typeof SLOT_STATES)[number];
export const SLOT_STATE_WORDS: Record<SlotState, string> = {
  upcoming: 'Upcoming',
  done: 'Done',
  not_marked_done: 'Not marked done',
  cancelled: 'Cancelled',
};
export function slotStateLabel(state: string): string {
  return SLOT_STATE_WORDS[state as SlotState] ?? state;
}

/** A slot as the screens show it: "Sun, 22 Nov 2026, 9:00–9:30 pm"; only the date when there is no slot. */
export function slotText(day: string | null, start: string | null, end: string | null): string {
  return day ? presentationLabel(day, start, end) : '—';
}

/** The same place written in different ways counts once: "  new DELHI " = "New Delhi". */
export function placeName(text: string | null): string {
  const clean = (text ?? '').trim().replace(/\s+/g, ' ');
  if (!clean) return 'Not given';
  return clean.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_m, gap: string, letter: string) => `${gap}${letter.toUpperCase()}`);
}

/** Counts of a list by a key, most first (ties by name). */
export function tally<T>(rows: T[], key: (row: T) => string): [string, number][] {
  const map = new Map<string, number>();
  for (const row of rows) {
    const k = key(row);
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
