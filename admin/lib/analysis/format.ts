// Words and small text helpers of the analysis connector. Pure: no database, no Next.js.
// The answers use the same words as the screens (stages, call names, roles), so a senior reads what the team reads.

import { CALL_CHOICE_LABELS, CALL_KIND_LABELS, type CallChoice, type CallKind } from '../calls';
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
