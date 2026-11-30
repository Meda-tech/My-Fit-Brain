// Package sessions (CRM sessions, step 1): the words and small rules the CRM panel shows. No database access; the
// database keeps the sessions and checks every rule when a session is booked or rescheduled (migration
// 20261128000000_package_sessions.sql: package_session_book(), package_session_move(), package_session_options()).
//
// The package journey: Sessions 1–8, each with Planned (the booked slot) and Actual (marked done), locked sessions
// with the amount still needed, and under each session what happened, in time order: booked, rescheduled, done, and
// the package payments made while that session was the next one, and the CRM calls about that session with every call
// attempt (Welcome under Session 1; Reminder, Session booking and Instalment under their own session).

import { presentationLabel, type FreeDay, type FreeSlotRow } from './booking';
import { rupees, type Milestone, type PackagePayment } from './package';
import { paymentMethodLabel } from '../components/payments/format';
import type { JourneyItem, JourneyStatus } from './journey';
import { CALL_CHOICE_LABELS, CALL_KIND_LABELS, type CallChoice, type CallEvent, type CallOutcome, type CrmCallKind } from './calls';
import { marksText, ratingText, type SessionMarks } from './feedback';

export interface SessionMove {
  moved_at: string;
  moved_by_name: string | null;
  from_counsellor_name: string | null;
  from_date: string;
  from_start: string;
  from_end: string;
  to_counsellor_name: string | null;
  to_date: string;
  to_start: string;
  to_end: string;
}

export interface PackageSession {
  id: string;
  session_no: number;
  counsellor_id: string;
  counsellor_name: string | null;
  on_date: string;
  start_time: string;
  end_time: string;
  status: 'booked' | 'done';
  booked_at: string;
  booked_by_name: string | null;
  done_at: string | null;
  done_by_name: string | null;
  /** Every reschedule, oldest first. */
  moves: SessionMove[];
}

/** A CRM call of a package (Welcome, Reminder, Session booking, Instalment) with its history, oldest first. */
export interface PackageCall {
  id: string;
  kind: CrmCallKind;
  /** The session the call is about (Welcome: 1). */
  session_no: number;
  status: 'open' | 'closed';
  outcome: CallOutcome | null;
  /** When the call shows in My tasks (a Reminder call is made when the session is booked, for later). */
  created_at: string;
  due_at: string;
  closed_at: string | null;
  logs: {
    id: string;
    at: string;
    entry: 'call' | 'event';
    choice: CallChoice | null;
    note: string | null;
    follow_up_at: string | null;
    event: CallEvent | null;
    by_name: string | null;
  }[];
}

/** The call to make now on a package: the open one, soonest due. `shows` is false while it is not in My tasks yet. */
export function openPackageCall(calls: PackageCall[], now: Date): { call: PackageCall; shows: boolean; late: boolean; priorCalls: number } | null {
  const call = calls.filter((c) => c.status === 'open').sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime())[0];
  if (!call) return null;
  return {
    call,
    shows: new Date(call.created_at).getTime() <= now.getTime(),
    late: new Date(call.due_at).getTime() < now.getTime(),
    priorCalls: call.logs.filter((l) => l.entry === 'call').length,
  };
}

/** What "Book session" / "Reschedule" shows, as the database calculates it (package_session_options()). */
export interface SessionOptions {
  session_no: number;
  sessions: number;
  /** Why nothing can be booked right now ("₹5,000 needed to unlock Session 2."), or null. */
  blocked: string | null;
  needed_paise: number | null;
  from: string;
  to: string;
  /** Every date of the window; reason null = allowed. */
  days: { date: string; reason: string | null }[];
  /** Free future slots on the allowed dates. */
  slots: FreeSlotRow[];
  /**
   * Book session only: the previous session is done but its feedback is not saved yet. The dialog shows the
   * "Session N feedback" form first (Session feedback, 2026-11-30).
   */
  feedback_session_id?: string | null;
  feedback_session_no?: number | null;
}

/**
 * Paid in total needed before a session (the same rule as the database, package_session_required()): the milestone
 * of that session, or of the nearest earlier one; a session after the last milestone needs the full package amount.
 * Default: ₹10,000 / 1 · ₹15,000 / 2 · ₹25,000 / 3 · ₹31,500 / 4 · full for 5–8.
 */
export function sessionRequiredPaise(milestones: Milestone[], sessionNo: number, totalPaise: number): number {
  const capped = milestones.map((m) => ({ session: m.session, paid_paise: Math.min(m.paid_paise, totalPaise) }));
  const last = capped.reduce((max, m) => Math.max(max, m.session), 0);
  if (sessionNo > last) return totalPaise;
  return capped.filter((m) => m.session <= sessionNo).reduce((max, m) => Math.max(max, m.paid_paise), 0);
}

/** One date of the booking window: why it is not allowed, or its free slots by counsellor (may be none). */
export interface SessionDay {
  date: string;
  reason: string | null;
  counsellors: FreeDay['counsellors'];
}

/** The window as the dialog lists it: every date in order, with its reason or its free slots. */
export function sessionDays(o: Pick<SessionOptions, 'days' | 'slots'>): SessionDay[] {
  const byDate = new Map<string, Map<string, FreeDay['counsellors'][number]>>();
  const sorted = [...o.slots].sort(
    (a, b) => a.on_date.localeCompare(b.on_date) || a.counsellor_name.localeCompare(b.counsellor_name) || a.start_time.localeCompare(b.start_time)
  );
  for (const s of sorted) {
    const day = byDate.get(s.on_date) ?? new Map();
    const c = day.get(s.counsellor_id) ?? { id: s.counsellor_id, name: s.counsellor_name, slots: [] };
    c.slots.push({ start: s.start_time, end: s.end_time });
    day.set(s.counsellor_id, c);
    byDate.set(s.on_date, day);
  }
  return [...o.days]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({ date: d.date, reason: d.reason, counsellors: d.reason ? [] : [...(byDate.get(d.date)?.values() ?? [])] }));
}

/** One row of the package journey (the same shape the purchase journey shows). */
export interface SessionTask {
  key: string;
  sessionNo: number;
  title: string;
  whoRole: 'Counsellor';
  who: string | null;
  status: JourneyStatus;
  /** The booked slot's start. */
  planned: string | null;
  plannedLabel?: string;
  /** "₹5,000 needed" (locked) · "Ready to book". */
  statusNote?: string;
  /** Marked done. */
  actual: string | null;
  /** Booked, the slot is over and it is not marked done. */
  late: boolean;
  actualLate: boolean;
  notNeeded: null;
  items: JourneyItem[];
  /** The booked (or done) session behind this row. */
  session: PackageSession | null;
  /** The next session, paid for, the previous one done: "Book session" sits on this row. */
  canBook: boolean;
  /** Locked: how much more must be paid in total. */
  neededPaise: number;
  /** A done session whose feedback is not saved yet. */
  feedbackPending: boolean;
}

export interface PackageJourneyInput {
  /** How many sessions the package has (8). */
  sessionsTotal: number;
  /** The whole package amount and what is paid so far (payments that count). */
  totalPaise: number;
  paidPaise: number;
  milestones: Milestone[];
  sessions: PackageSession[];
  payments: PackagePayment[];
  /** The CRM calls of the package, with their history. */
  calls?: PackageCall[];
  /**
   * Per done session: whether session notes exist (the CRM never sees their text) and the client's feedback, or none
   * while it is pending (Session feedback, 2026-11-30).
   */
  marks?: SessionMarks[];
}

const slotAt = (date: string, time: string) => new Date(`${date}T${time.slice(0, 8)}+05:30`).toISOString();
const ms = (iso: string) => new Date(iso).getTime();
const byTime = (a: JourneyItem, b: JourneyItem) => ms(a.at) - ms(b.at);
const item = (at: string, kind: JourneyItem['kind'], title: string, detail: string | null, by: string | null): JourneyItem => ({
  at,
  kind,
  title,
  detail,
  note: null,
  by,
  followUp: null,
});

/** "Preeti, Thu, 3 Dec 2026, 10:00–10:30 am". */
function slotText(counsellor: string | null, date: string, start: string, end: string): string {
  return `${counsellor ?? 'Counsellor'}, ${presentationLabel(date, start, end)}`;
}

export function buildPackageJourney(input: PackageJourneyInput, now: Date): SessionTask[] {
  const sessions = [...input.sessions].sort((a, b) => a.session_no - b.session_no);
  const total = Math.max(input.sessionsTotal, sessions.length);
  const nextNo = sessions.length + 1;
  const allDone = sessions.every((s) => s.status === 'done');

  // A package payment sits under the session that was next when it was paid (the first one not done by then).
  const paymentItems: JourneyItem[][] = Array.from({ length: total }, () => []);
  for (const p of input.payments) {
    const doneBefore = sessions.filter((s) => s.done_at && ms(s.done_at) < ms(p.paid_at)).length;
    const manual = p.provider === 'offline';
    paymentItems[Math.min(doneBefore, total - 1)].push(
      item(
        p.paid_at,
        'client',
        `Package payment ${rupees(p.amount_paise)}${p.refund_needed ? ' – refund needed, not counted' : ''}`,
        `${paymentMethodLabel(p)} · ${manual ? 'manual payment' : 'in the app'}`,
        manual ? p.recorded_by_name : null
      )
    );
  }

  // A CRM call sits under the session it is about: when it was made, every call attempt, and how it closed.
  const callItems: JourneyItem[][] = Array.from({ length: total }, () => []);
  for (const c of input.calls ?? []) {
    const label = CALL_KIND_LABELS[c.kind];
    const under = callItems[Math.min(Math.max(c.session_no, 1), total) - 1];
    for (const l of c.logs) {
      if (l.entry === 'call' && l.choice) {
        under.push({ at: l.at, kind: 'call', title: `${label}: ${CALL_CHOICE_LABELS[l.choice]}`, detail: null, note: l.note, by: l.by_name, followUp: l.follow_up_at });
      } else if (l.event === 'created') {
        under.push(item(l.at, 'system', label, l.note, null));
      } else if (l.event === 'session_rescheduled') {
        under.push(item(l.at, 'system', 'Reminder call moved', l.note, l.by_name));
      } else if (l.event === 'session_booked' || l.event === 'session_done' || l.event === 'feedback_received') {
        under.push(item(l.at, 'system', `${label} closed`, l.note, null));
      }
    }
  }

  return Array.from({ length: total }, (_, i) => {
    const n = i + 1;
    const s = sessions.find((x) => x.session_no === n) ?? null;
    const items = [...paymentItems[i], ...callItems[i]];
    const base = { key: `session-${n}`, sessionNo: n, title: `Session ${n}`, whoRole: 'Counsellor' as const, actualLate: false, notNeeded: null };

    if (s) {
      // The slot it was first booked into: where the first reschedule moved it from.
      const first = s.moves[0];
      items.push(
        item(
          s.booked_at,
          'system',
          'Session booked',
          first ? slotText(first.from_counsellor_name, first.from_date, first.from_start, first.from_end) : slotText(s.counsellor_name, s.on_date, s.start_time, s.end_time),
          s.booked_by_name
        )
      );
      for (const m of s.moves) {
        items.push(
          item(
            m.moved_at,
            'system',
            'Rescheduled',
            `${presentationLabel(m.from_date, m.from_start, m.from_end)} → ${slotText(m.to_counsellor_name, m.to_date, m.to_start, m.to_end)}`,
            m.moved_by_name
          )
        );
      }
      if (s.done_at) items.push(item(s.done_at, 'client', 'Session done', null, s.done_by_name));
      const done = s.status === 'done';
      // Under a done session: notes exist ✓ (never their text) and the feedback, or "Feedback pending".
      const mark = (input.marks ?? []).find((m) => m.session_id === s.id) ?? null;
      if (done && mark?.feedback) {
        items.push({
          at: mark.feedback.recorded_at,
          kind: 'client',
          title: `Session ${n} feedback ${ratingText(mark.feedback.rating)}`,
          detail: null,
          note: mark.feedback.feedback,
          by: mark.feedback.recorded_by_name,
          followUp: null,
        });
      }
      return {
        ...base,
        who: s.counsellor_name,
        status: done ? 'done' : 'open',
        statusNote: done && input.marks ? marksText(mark) : undefined,
        feedbackPending: done && !!input.marks && !mark?.feedback,
        planned: slotAt(s.on_date, s.start_time),
        plannedLabel: presentationLabel(s.on_date, s.start_time, s.end_time),
        actual: s.done_at,
        late: !done && now.getTime() > new Date(slotAt(s.on_date, s.end_time)).getTime(),
        items: items.sort(byTime),
        session: s,
        canBook: false,
        neededPaise: 0,
      };
    }

    const needed = Math.max(sessionRequiredPaise(input.milestones, n, input.totalPaise) - input.paidPaise, 0);
    const canBook = needed === 0 && n === nextNo && allDone;
    return {
      ...base,
      who: null,
      status: needed > 0 ? 'locked' : 'upcoming',
      statusNote: needed > 0 ? `${rupees(needed)} needed` : canBook ? 'Ready to book' : undefined,
      planned: null,
      actual: null,
      late: false,
      items: items.sort(byTime),
      session: null,
      canBook,
      neededPaise: needed,
      feedbackPending: false,
    };
  });
}

export const SESSION_BOOK_FAILED = 'The session could not be booked. Please try again.';
export const SESSION_MOVE_FAILED = 'The session could not be moved. Please try again.';

// --- My sessions and session notes (CRM sessions step 3) ----------------------------------------------------------

/** A session as "My sessions" lists it (my_sessions()): a counsellor's own, or any for a super admin. */
export interface MySessionRow {
  id: string;
  package_purchase_id: string;
  session_no: number;
  /** How many sessions the package has (8). */
  sessions: number;
  counsellor_id: string;
  counsellor_name: string | null;
  on_date: string;
  start_time: string;
  end_time: string;
  status: 'booked' | 'done';
  done_at: string | null;
  done_by_name: string | null;
  client_id: string | null;
  client_name: string | null;
  phone: string;
}

/**
 * The notes of one session, written when it was marked done. Read only by the counsellors who have access to that
 * client and by super admins (the database decides); never by CRM, coordinators or the client.
 */
export interface SessionNote {
  session_id: string;
  client_id: string | null;
  session_no: number;
  session_date: string;
  counsellor_name: string | null;
  notes: string;
  written_at: string;
  written_by_name: string | null;
}

export const SESSION_NOTES_MAX = 10000;
export const SESSION_NOTES_HINT = 'What was discussed, homework, plan for next time';
export const SESSION_NOTES_REQUIRED = 'Write the session notes.';

/** The session's start as an instant (India time). */
export function sessionStartsAt(s: Pick<MySessionRow, 'on_date' | 'start_time'>): Date {
  return new Date(slotAt(s.on_date, s.start_time));
}

/** Notes in date order (then session number), as every list shows them. */
export function sortNotes(notes: SessionNote[]): SessionNote[] {
  return [...notes].sort((a, b) => a.session_date.localeCompare(b.session_date) || a.session_no - b.session_no);
}

/** Checks the notes typed in "Session done" (the database checks again). */
export function checkSessionNotes(raw: unknown): { ok: true; notes: string } | { ok: false; error: string } {
  const notes = typeof raw === 'string' ? raw.trim() : '';
  if (notes.length === 0) return { ok: false, error: SESSION_NOTES_REQUIRED };
  if (notes.length > SESSION_NOTES_MAX) return { ok: false, error: `The session notes are too long (${SESSION_NOTES_MAX.toLocaleString('en-IN')} characters at most).` };
  return { ok: true, notes };
}
