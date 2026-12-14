import { z } from 'zod';

import { read } from '../db';
import { dateTime, nowLabel, resolvePeriod, type Period } from '../dates';
import { answer, clientLabel, count, pageNote, slotStateLabel, slotText, table, type SlotState, type StaffName } from '../format';
import { clientFilter, clientInput, findStaff, limitInput, pageInput, pageOf, periodInput, staffAs, staffInput } from './inputs';
import { AskAgain, defineTool } from './types';

// Package sessions one by one, placed on the date of their slot. Never the session notes.

export interface SessionLine {
  client_name: string | null;
  mobile_ending: string | null;
  session_no: number;
  counsellor_name: string | null;
  crm_name: string | null;
  day: string;
  slot_from: string | null;
  slot_to: string | null;
  state: string;
  booked_at: Date | null;
  booked_by_name: string | null;
  done_at: Date | null;
  done_by_name: string | null;
  reschedules: number;
}

export interface SessionTotals {
  n: number;
  upcoming: number;
  done: number;
  not_marked: number;
  rescheduled: number;
}

export const SESSION_STATES = ['upcoming', 'done', 'not_marked_done'] as const;

function what(x: SessionLine): string {
  if (x.state === 'done') return `Done ${dateTime(x.done_at)}${x.done_by_name ? ` · by ${x.done_by_name}` : ''}`;
  return slotStateLabel(x.state);
}

/** Pure: the rows as an answer. */
export function renderSessions(input: { period: Period | null; filters: string[]; totals: SessionTotals; rows: SessionLine[]; page: number; limit: number; now: Date }): string {
  const { period, filters, totals: t, rows, page, limit, now } = input;
  const head = `**Package sessions**${period ? ` · slot date in ${period.label}` : ''}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  if (t.n === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No session matches.');
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(t.n, 'session')}**: ${t.upcoming} upcoming, ${t.done} done, ${t.not_marked} not marked done (the slot is over). Rescheduled at least once: ${t.rescheduled}.`,
    rows.length > 0
      ? table(
          ['Slot', 'Client', 'Session', 'Counsellor', 'CRM', 'State', 'Booked', 'Reschedules'],
          rows.map((x) => [
            slotText(x.day, x.slot_from, x.slot_to),
            clientLabel(x.client_name, x.mobile_ending),
            `Session ${x.session_no}`,
            x.counsellor_name ?? '—',
            x.crm_name ?? 'Not assigned yet',
            what(x),
            x.booked_by_name ? `${dateTime(x.booked_at)} · by ${x.booked_by_name}` : dateTime(x.booked_at),
            x.reschedules,
          ]),
        )
      : null,
    pageNote(rows.length, t.n, page, limit),
    'The counsellor marks a session done from its start, with session notes (the notes are private to the counsellors and are not part of this connector). "Not marked done" means the slot is over and nobody has marked it.',
  );
}

export const listSessions = defineTool({
  name: 'list_sessions',
  title: 'Package sessions, one by one',
  description:
    'Lists the counselling sessions of started packages, one row each: the slot, the client, the session number, the counsellor, the CRM person, the state (upcoming, done, not marked done), who booked it and how often it was rescheduled. ' +
    'Placed on the slot date: without dates the last 7 days; with state upcoming or not_marked_done and no dates, all of them. Filter by state, counsellor or CRM person, session number, or client. ' +
    'Answers "which sessions are coming up this week?", "which sessions were not marked done?", "how many sessions did Preeti take last month?". Session notes are never shown.',
  input: z.object({
    ...periodInput,
    state: z.enum(SESSION_STATES).optional().describe('upcoming, done or not_marked_done (the slot is over, not marked).'),
    staff: staffInput.describe('Only the sessions of this counsellor, or of this CRM person\'s clients, by name.'),
    session_no: z.number().int().min(1).max(60).optional().describe('Only this session number, for example 1 for first sessions.'),
    client: clientInput,
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    const rightNow = args.state === 'upcoming' || args.state === 'not_marked_done';
    const givenDates = args.period !== undefined || args.from !== undefined || args.to !== undefined;
    let period: Period | null = null;
    if (givenDates || !rightNow) {
      const result = resolvePeriod(args, now, 'last_7_days');
      if (!result.ok) throw new AskAgain(result.error);
      period = result.period;
    }
    const d1 = period?.from ?? null;
    const d2 = period?.to ?? null;
    const state = args.state ?? null;
    const no = args.session_no ?? null;
    const soonFirst = args.state === 'upcoming';
    const who = clientFilter(args.client);
    const name = who.name;
    const ending = who.ending;
    const { limit, page, offset } = pageOf(args);
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const role = staffAs(staff, ['counsellor', 'crm'], 'a counsellor or a CRM person');
      const counsellor = role === 'counsellor' ? (staff?.staff_id ?? null) : null;
      const crm = role === 'crm' ? (staff?.staff_id ?? null) : null;
      const [totals, rows] = await Promise.all([
        sql<SessionTotals[]>`
          SELECT count(*)::int AS n,
                 (count(*) FILTER (WHERE state = 'upcoming'))::int AS upcoming,
                 (count(*) FILTER (WHERE state = 'done'))::int AS done,
                 (count(*) FILTER (WHERE state = 'not_marked_done'))::int AS not_marked,
                 (count(*) FILTER (WHERE reschedules > 0))::int AS rescheduled
          FROM analysis.sessions
          WHERE (${d1}::date IS NULL OR (on_date >= ${d1}::date AND on_date <= ${d2}::date))
            AND (${state}::text IS NULL OR state = ${state})
            AND (${no}::int IS NULL OR session_no = ${no}::int)
            AND (${counsellor}::uuid IS NULL OR counsellor_id = ${counsellor}::uuid)
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})`,
        sql<SessionLine[]>`
          SELECT client_name, mobile_ending, session_no, counsellor_name, crm_name, on_date::text AS day,
                 start_time::text AS slot_from, end_time::text AS slot_to, state, booked_at, booked_by_name, done_at, done_by_name, reschedules
          FROM analysis.sessions
          WHERE (${d1}::date IS NULL OR (on_date >= ${d1}::date AND on_date <= ${d2}::date))
            AND (${state}::text IS NULL OR state = ${state})
            AND (${no}::int IS NULL OR session_no = ${no}::int)
            AND (${counsellor}::uuid IS NULL OR counsellor_id = ${counsellor}::uuid)
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})
          ORDER BY CASE WHEN ${soonFirst}::boolean THEN on_date END ASC NULLS LAST,
                   CASE WHEN ${soonFirst}::boolean THEN start_time END ASC NULLS LAST,
                   on_date DESC, start_time DESC, session_id
          LIMIT ${limit} OFFSET ${offset}`,
      ]);
      return { staff, role, totals: totals[0] ?? { n: 0, upcoming: 0, done: 0, not_marked: 0, rescheduled: 0 }, rows };
    });
    const filters = [
      state ? slotStateLabel(state as SlotState).toLowerCase() : null,
      no ? `Session ${no}` : null,
      data.staff ? (data.role === 'counsellor' ? `counsellor ${data.staff.name}` : `clients of ${data.staff.name}`) : null,
      who.text,
    ].filter((f): f is string => f !== null);
    return renderSessions({ period, filters, totals: data.totals, rows: data.rows, page, limit, now });
  },
});
