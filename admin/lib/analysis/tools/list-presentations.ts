import { z } from 'zod';

import { read } from '../db';
import { dateTime, nowLabel, resolvePeriod, type Period } from '../dates';
import { SLOT_STATES, answer, clientLabel, count, pageNote, slotStateLabel, slotText, table, type SlotState, type StaffName } from '../format';
import { clientFilter, clientInput, findStaff, limitInput, pageInput, pageOf, periodInput, staffAs, staffInput } from './inputs';
import { AskAgain, defineTool } from './types';

// Report presentations one by one, placed on the date of their slot. A presentation an admin marked done without a
// slot (it happened outside the system) has only a date.

export interface PresentationLine {
  client_name: string | null;
  mobile_ending: string | null;
  assessment_code: string | null;
  counsellor_name: string | null;
  coordinator_name: string | null;
  day: string;
  slot_from: string | null;
  slot_to: string | null;
  state: string;
  booked_at: Date | null;
  booked_by_name: string | null;
  done_at: Date | null;
  done_by_name: string | null;
  cancelled_at: Date | null;
  marked_by_admin: boolean;
  reschedules: number;
}

export interface PresentationTotals {
  n: number;
  upcoming: number;
  done: number;
  not_marked: number;
  cancelled: number;
  rescheduled: number;
}

function what(p: PresentationLine): string {
  if (p.state === 'done') return `Done ${dateTime(p.done_at)}${p.marked_by_admin ? ' · marked by admin' : p.done_by_name ? ` · by ${p.done_by_name}` : ''}`;
  if (p.state === 'cancelled') return `Cancelled ${dateTime(p.cancelled_at)}`;
  return slotStateLabel(p.state);
}

/** Pure: the rows as an answer. */
export function renderPresentations(input: { period: Period | null; filters: string[]; totals: PresentationTotals; rows: PresentationLine[]; page: number; limit: number; now: Date }): string {
  const { period, filters, totals: t, rows, page, limit, now } = input;
  const head = `**Report presentations**${period ? ` · slot date in ${period.label}` : ''}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  if (t.n === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No report presentation matches.');
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(t.n, 'presentation')}**: ${t.upcoming} upcoming, ${t.done} done, ${t.not_marked} not marked done (the slot is over), ${t.cancelled} cancelled. Rescheduled at least once: ${t.rescheduled}.`,
    rows.length > 0
      ? table(
          ['Slot', 'Client', 'Assessment', 'Counsellor', 'Coordinator', 'State', 'Booked', 'Reschedules'],
          rows.map((p) => [
            slotText(p.day, p.slot_from, p.slot_to),
            clientLabel(p.client_name, p.mobile_ending),
            p.assessment_code ?? '—',
            p.counsellor_name ?? '—',
            p.coordinator_name ?? 'Not assigned yet',
            what(p),
            p.booked_by_name ? `${dateTime(p.booked_at)} · by ${p.booked_by_name}` : dateTime(p.booked_at),
            p.reschedules,
          ]),
        )
      : null,
    pageNote(rows.length, t.n, page, limit),
    'The counsellor marks a presentation done from the start of its slot; "not marked done" means the slot is over and nobody has marked it. A cancelled booking frees the slot and the Booking call opens again.',
  );
}

export const listPresentations = defineTool({
  name: 'list_presentations',
  title: 'Report presentations, one by one',
  description:
    'Lists report presentations, one row each: the slot, the client, the assessment code, the counsellor, the coordinator, the state (upcoming, done, not marked done, cancelled), who booked it and how often it was rescheduled. ' +
    'Placed on the slot date: without dates the last 7 days; with state upcoming or not_marked_done and no dates, all of them. Filter by state, counsellor or coordinator, or client. ' +
    'Answers "which presentations are coming up?", "which presentations were not marked done?", "how many presentations did Preeti do last week?".',
  input: z.object({
    ...periodInput,
    state: z.enum(SLOT_STATES).optional().describe('upcoming, done, not_marked_done (the slot is over, not marked) or cancelled.'),
    staff: staffInput.describe('Only the presentations of this counsellor, or of this coordinator\'s clients, by name.'),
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
    const soonFirst = args.state === 'upcoming';
    const who = clientFilter(args.client);
    const name = who.name;
    const ending = who.ending;
    const { limit, page, offset } = pageOf(args);
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const role = staffAs(staff, ['counsellor', 'coordinator'], 'a counsellor or a coordinator');
      const counsellor = role === 'counsellor' ? (staff?.staff_id ?? null) : null;
      const coordinator = role === 'coordinator' ? (staff?.staff_id ?? null) : null;
      const [totals, rows] = await Promise.all([
        sql<PresentationTotals[]>`
          SELECT count(*)::int AS n,
                 (count(*) FILTER (WHERE state = 'upcoming'))::int AS upcoming,
                 (count(*) FILTER (WHERE state = 'done'))::int AS done,
                 (count(*) FILTER (WHERE state = 'not_marked_done'))::int AS not_marked,
                 (count(*) FILTER (WHERE state = 'cancelled'))::int AS cancelled,
                 (count(*) FILTER (WHERE reschedules > 0))::int AS rescheduled
          FROM analysis.presentations
          WHERE (${d1}::date IS NULL OR (on_date >= ${d1}::date AND on_date <= ${d2}::date))
            AND (${state}::text IS NULL OR state = ${state})
            AND (${counsellor}::uuid IS NULL OR counsellor_id = ${counsellor}::uuid)
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})`,
        sql<PresentationLine[]>`
          SELECT client_name, mobile_ending, assessment_code, counsellor_name, coordinator_name, on_date::text AS day,
                 start_time::text AS slot_from, end_time::text AS slot_to, state, booked_at, booked_by_name, done_at, done_by_name,
                 cancelled_at, marked_by_admin, reschedules
          FROM analysis.presentations
          WHERE (${d1}::date IS NULL OR (on_date >= ${d1}::date AND on_date <= ${d2}::date))
            AND (${state}::text IS NULL OR state = ${state})
            AND (${counsellor}::uuid IS NULL OR counsellor_id = ${counsellor}::uuid)
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})
          ORDER BY CASE WHEN ${soonFirst}::boolean THEN on_date END ASC NULLS LAST,
                   CASE WHEN ${soonFirst}::boolean THEN start_time END ASC NULLS LAST,
                   on_date DESC, start_time DESC NULLS LAST, presentation_id
          LIMIT ${limit} OFFSET ${offset}`,
      ]);
      return { staff, role, totals: totals[0] ?? { n: 0, upcoming: 0, done: 0, not_marked: 0, cancelled: 0, rescheduled: 0 }, rows };
    });
    const filters = [
      state ? slotStateLabel(state as SlotState).toLowerCase() : null,
      data.staff ? (data.role === 'counsellor' ? `counsellor ${data.staff.name}` : `clients of ${data.staff.name}`) : null,
      who.text,
    ].filter((f): f is string => f !== null);
    return renderPresentations({ period, filters, totals: data.totals, rows: data.rows, page, limit, now });
  },
});
