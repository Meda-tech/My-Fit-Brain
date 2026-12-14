import { z } from 'zod';

import { lateText, workingMinutesBetween } from '../../follow-ups';
import { read } from '../db';
import { dateOnly, dateTime, nowLabel, resolvePeriod, type Period } from '../dates';
import { answer, clientLabel, count, pageNote, rupees, slotText, table, taskLabel, type StaffName } from '../format';
import { clientFilter, clientInput, findStaff, limitInput, pageInput, pageOf, periodInput, staffAs, staffInput } from './inputs';
import { AskAgain, defineTool } from './types';

// Started packages one by one (the CRM page): money, sessions, the next session and the open CRM call.

export interface PackageLine {
  client_name: string | null;
  mobile_ending: string | null;
  crm_name: string | null;
  coordinator_name: string | null;
  started_at: Date;
  payment_plan: string;
  total_paise: number;
  paid_paise: number;
  remaining_paise: number;
  sessions_total: number | null;
  sessions_done: number;
  booked_session_no: number | null;
  booked_day: string | null;
  booked_from: string | null;
  booked_to: string | null;
  booked_session_counsellor: string | null;
  next_session_no: number | null;
  needed_paise: number | null;
  open_call_kind: string | null;
  open_call_session_no: number | null;
  open_call_shows_at: Date | null;
  open_call_due_at: Date | null;
}

export interface PackageTotals {
  n: number;
  total_paise: number;
  paid_paise: number;
  remaining_paise: number;
  fully_paid: number;
  session_booked: number;
  needs_money: number;
  needs_booking: number;
  finished: number;
}

export const PACKAGE_SHOWS = ['all', 'not_fully_paid', 'fully_paid', 'needs_money', 'needs_booking', 'session_booked', 'all_sessions_done'] as const;
export type PackageShow = (typeof PACKAGE_SHOWS)[number];

const SHOW_WORDS: Record<PackageShow, string> = {
  all: 'all',
  not_fully_paid: 'not fully paid',
  fully_paid: 'fully paid',
  needs_money: 'waiting for money before the next session',
  needs_booking: 'next session can be booked and is not',
  session_booked: 'a session is booked',
  all_sessions_done: 'all sessions done',
};

/** True when a booked slot has ended (India time). */
function slotOver(day: string | null, to: string | null, now: Date): boolean {
  if (!day || !to) return false;
  const end = new Date(`${day}T${to.length === 5 ? `${to}:00` : to}+05:30`);
  return !Number.isNaN(end.getTime()) && end.getTime() < now.getTime();
}

/** "Session 3 · Thu, 3 Dec 2026, 10:00–10:30 am · Preeti" · "Session 4 not booked · ₹5,000 needed" · "All completed". */
function nextSession(k: PackageLine, now: Date): string {
  if (k.booked_session_no) {
    const slot = `Session ${k.booked_session_no} · ${slotText(k.booked_day, k.booked_from, k.booked_to)}${k.booked_session_counsellor ? ` · ${k.booked_session_counsellor}` : ''}`;
    return slotOver(k.booked_day, k.booked_to, now) ? `${slot} · slot over, not marked done` : slot;
  }
  if (k.sessions_total !== null && k.sessions_done >= k.sessions_total) return 'All completed';
  if (!k.next_session_no) return '—';
  return k.needed_paise ? `Session ${k.next_session_no} not booked · ${rupees(k.needed_paise)} needed first` : `Session ${k.next_session_no} not booked · can be booked`;
}

function openCall(k: PackageLine, now: Date): string {
  if (!k.open_call_kind) return '—';
  const label = taskLabel(k.open_call_kind, k.open_call_session_no, 'crm');
  if (k.open_call_shows_at && new Date(k.open_call_shows_at).getTime() > now.getTime()) return `${label} · in My tasks from ${dateTime(k.open_call_shows_at)}`;
  if (!k.open_call_due_at) return label;
  const due = new Date(k.open_call_due_at);
  return due.getTime() < now.getTime() ? `${label} · ${lateText(workingMinutesBetween(due, now))}` : `${label} · due ${dateTime(due)}`;
}

/** Pure: the rows as an answer. */
export function renderPackages(input: { period: Period | null; filters: string[]; totals: PackageTotals; rows: PackageLine[]; page: number; limit: number; now: Date }): string {
  const { period, filters, totals: t, rows, page, limit, now } = input;
  const head = `**Started packages**${period ? ` · started in ${period.label}` : ''}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  if (t.n === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No started package matches.');
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(t.n, 'package')}** worth ${rupees(t.total_paise)}: ${rupees(t.paid_paise)} paid, ${rupees(t.remaining_paise)} still to come. Fully paid: ${t.fully_paid}.`,
    `Right now: ${t.session_booked} with a session booked · ${t.needs_booking} where the next session can be booked and is not · ${t.needs_money} waiting for money before the next session · ${t.finished} with all sessions done.`,
    rows.length > 0
      ? table(
          ['Client', 'CRM', 'Started', 'Paid of total', 'Remaining', 'Sessions done', 'Next session', 'Open CRM call'],
          rows.map((k) => [
            clientLabel(k.client_name, k.mobile_ending),
            k.crm_name ?? 'Not assigned yet',
            dateOnly(k.started_at),
            `${rupees(k.paid_paise)} of ${rupees(k.total_paise)}${k.payment_plan === 'custom' ? ' (custom plan)' : ''}`,
            k.remaining_paise > 0 ? rupees(k.remaining_paise) : 'Fully paid',
            `${k.sessions_done} of ${k.sessions_total ?? '—'}`,
            nextSession(k, now),
            openCall(k, now),
          ]),
        )
      : null,
    pageNote(rows.length, t.n, page, limit),
    'A package starts once its start amount is paid, and then belongs to a CRM person. A session can be booked only when the plan\'s amount for it is paid and the session before it is marked done. For the money side alone use list_pending_money; for every session use list_sessions.',
  );
}

export const listPackages = defineTool({
  name: 'list_packages',
  title: 'Started packages, one by one',
  description:
    'Lists started counselling packages (the CRM page), one row each: the client, the CRM person, when it started, paid of the total, what remains, sessions done, the next session (booked slot, or what is needed to book it) and the open CRM call. ' +
    'With totals: money paid and still to come, how many wait for money, for a booking, or are finished. Filter by CRM person or coordinator, by what to show, by start date, or by client. ' +
    'Answers "how many packages are running?", "which clients are waiting for a session booking?", "which packages are fully paid?", "show Anushka\'s packages".',
  input: z.object({
    show: z
      .enum(PACKAGE_SHOWS)
      .optional()
      .describe('all (default), not_fully_paid, fully_paid, needs_money (next session locked until an instalment is paid), needs_booking (next session can be booked and is not), session_booked, all_sessions_done.'),
    staff: staffInput.describe('Only the packages of this CRM person, or of this coordinator\'s clients, by name.'),
    client: clientInput,
    ...periodInput,
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    const givenDates = args.period !== undefined || args.from !== undefined || args.to !== undefined;
    let period: Period | null = null;
    if (givenDates) {
      const result = resolvePeriod(args, now, 'all_time');
      if (!result.ok) throw new AskAgain(result.error);
      period = result.period;
    }
    const s = period?.start ?? null;
    const e = period?.end ?? null;
    const show: PackageShow = args.show ?? 'all';
    const who = clientFilter(args.client);
    const name = who.name;
    const ending = who.ending;
    const { limit, page, offset } = pageOf(args);
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const role = staffAs(staff, ['crm', 'coordinator'], 'a CRM person or a coordinator');
      const crm = role === 'crm' ? (staff?.staff_id ?? null) : null;
      const coordinator = role === 'coordinator' ? (staff?.staff_id ?? null) : null;
      const [totals, rows] = await Promise.all([
        sql<PackageTotals[]>`
          SELECT count(*)::int AS n,
                 coalesce(sum(total_paise), 0)::float8 AS total_paise,
                 coalesce(sum(paid_paise), 0)::float8 AS paid_paise,
                 coalesce(sum(remaining_paise), 0)::float8 AS remaining_paise,
                 (count(*) FILTER (WHERE fully_paid))::int AS fully_paid,
                 (count(*) FILTER (WHERE booked_session_no IS NOT NULL))::int AS session_booked,
                 (count(*) FILTER (WHERE booked_session_no IS NULL AND needed_paise > 0))::int AS needs_money,
                 (count(*) FILTER (WHERE booked_session_no IS NULL AND next_session_no IS NOT NULL AND needed_paise IS NULL))::int AS needs_booking,
                 (count(*) FILTER (WHERE sessions_done >= sessions_total))::int AS finished
          FROM analysis.packages
          WHERE (${s}::timestamptz IS NULL OR (started_at >= ${s}::timestamptz AND started_at < ${e}::timestamptz))
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})
            AND (${show}::text = 'all'
              OR (${show}::text = 'not_fully_paid' AND NOT fully_paid)
              OR (${show}::text = 'fully_paid' AND fully_paid)
              OR (${show}::text = 'needs_money' AND booked_session_no IS NULL AND needed_paise > 0)
              OR (${show}::text = 'needs_booking' AND booked_session_no IS NULL AND next_session_no IS NOT NULL AND needed_paise IS NULL)
              OR (${show}::text = 'session_booked' AND booked_session_no IS NOT NULL)
              OR (${show}::text = 'all_sessions_done' AND sessions_done >= sessions_total))`,
        sql<PackageLine[]>`
          SELECT client_name, mobile_ending, crm_name, coordinator_name, started_at, payment_plan,
                 total_paise::float8 AS total_paise, paid_paise::float8 AS paid_paise, remaining_paise::float8 AS remaining_paise,
                 sessions_total, sessions_done, booked_session_no, booked_session_date::text AS booked_day,
                 booked_session_start::text AS booked_from, booked_session_end::text AS booked_to, booked_session_counsellor,
                 next_session_no, needed_paise::float8 AS needed_paise, open_call_kind, open_call_session_no, open_call_shows_at, open_call_due_at
          FROM analysis.packages
          WHERE (${s}::timestamptz IS NULL OR (started_at >= ${s}::timestamptz AND started_at < ${e}::timestamptz))
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})
            AND (${show}::text = 'all'
              OR (${show}::text = 'not_fully_paid' AND NOT fully_paid)
              OR (${show}::text = 'fully_paid' AND fully_paid)
              OR (${show}::text = 'needs_money' AND booked_session_no IS NULL AND needed_paise > 0)
              OR (${show}::text = 'needs_booking' AND booked_session_no IS NULL AND next_session_no IS NOT NULL AND needed_paise IS NULL)
              OR (${show}::text = 'session_booked' AND booked_session_no IS NOT NULL)
              OR (${show}::text = 'all_sessions_done' AND sessions_done >= sessions_total))
          ORDER BY started_at DESC, package_id
          LIMIT ${limit} OFFSET ${offset}`,
      ]);
      const none: PackageTotals = { n: 0, total_paise: 0, paid_paise: 0, remaining_paise: 0, fully_paid: 0, session_booked: 0, needs_money: 0, needs_booking: 0, finished: 0 };
      return { staff, role, totals: totals[0] ?? none, rows };
    });
    const filters = [
      show !== 'all' ? SHOW_WORDS[show] : null,
      data.staff ? (data.role === 'crm' ? `CRM ${data.staff.name}` : `clients of ${data.staff.name}`) : null,
      who.text,
    ].filter((f): f is string => f !== null);
    return renderPackages({ period, filters, totals: data.totals, rows: data.rows, page, limit, now });
  },
});
