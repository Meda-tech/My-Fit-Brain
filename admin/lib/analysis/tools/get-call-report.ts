import { z } from 'zod';

import { COORDINATOR_CALL_KINDS, CRM_CALL_KINDS } from '../../calls';
import { read } from '../db';
import { dateTime, nowLabel, type Period } from '../dates';
import { RESPONSE_LABELS, TEAM_LABELS, answer, clientLabel, moreNote, roleLabel, share, table, taskLabel, type CallResponse, type StaffName, type Team } from '../format';
import { findStaff, periodInput, staffInput, periodOf } from './inputs';
import { defineTool } from './types';

// "Is Reetu calling on time?" Three counts, each with its own date, said in the answer:
//   given    = new calls that came into the person's list in the period (the day the call shows in My tasks);
//   due      = calls whose FIRST due time fell in the period, by what happened (analysis.calls.response);
//   made     = "Mark as call done" entries made in the period, under the person who really made each one.
// Calls closed by a rule that were never due (before go-live, not needed) are left out of all three.

export interface OwnedRow {
  owner_id: string | null;
  owner_name: string | null;
  team: string;
  given: number;
  due: number;
  on_time: number;
  late: number;
  never: number;
  overdue: number;
  client_first: number;
  not_due: number;
}

export interface MadeRow {
  made_by_id: string | null;
  made_by_name: string | null;
  made: number;
  talked: number;
  not_picked: number;
  not_interested: number;
  on_time: number;
}

export interface CallRow {
  kind: string;
  session_no: number | null;
  team: string;
  client_name: string | null;
  mobile_ending: string | null;
  first_due_at: Date | null;
  first_attempt_at: Date | null;
  attempts: number;
  response: string;
  total: number;
}

const CALL_LIST = 60;

/** Calls that needed a call by their due time: the on-time share is counted among these. */
function needed(r: Pick<OwnedRow, 'on_time' | 'late' | 'never' | 'overdue'>): number {
  return r.on_time + r.late + r.never + r.overdue;
}

/** Pure: the rows as an answer. */
export function renderCallReport(input: {
  period: Period;
  staff: StaffName | null;
  team: string | null;
  kind: string | null;
  owned: OwnedRow[];
  made: MadeRow[];
  calls: CallRow[] | null;
  now: Date;
}): string {
  const { period, staff, team, kind, owned, made, calls, now } = input;
  const filters = [
    staff ? `${staff.name} (${roleLabel(staff.role)})` : null,
    team ? TEAM_LABELS[team as Team] : null,
    kind ? taskLabel(kind, null, 'coordinator') : null,
  ].filter(Boolean);
  const head = `**Calls** · ${period.label}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;

  const ownedRows = [...owned].sort((a, b) => b.due - a.due || b.given - a.given || (a.owner_name ?? '').localeCompare(b.owner_name ?? ''));
  const madeRows = [...made].sort((a, b) => b.made - a.made || (a.made_by_name ?? '').localeCompare(b.made_by_name ?? ''));
  const nothing = ownedRows.every((r) => r.given === 0 && r.due === 0) && madeRows.length === 0;
  if (nothing) {
    return answer(head, `As of ${nowLabel(now)}.`, 'No calls were given, became due or were made in this period.');
  }

  // "Not due yet" can only hold something when the period reaches into today: the column is left out otherwise.
  const anyNotDue = ownedRows.some((r) => r.not_due > 0);
  const total = ownedRows.reduce(
    (a, r) => ({ on_time: a.on_time + r.on_time, late: a.late + r.late, never: a.never + r.never, overdue: a.overdue + r.overdue }),
    { on_time: 0, late: 0, never: 0, overdue: 0 },
  );

  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    needed(total) > 0
      ? `**Called on time: ${share(total.on_time, needed(total))}** of the calls that needed a call by their due time in this period.`
      : null,
    '**Calls each person had** (counted under the person who has the client today)',
    table(
      ['Person', 'Team', 'New calls given', 'Became due', 'Called on time', 'Called late', 'Never called', 'Not called yet, overdue', 'Client did the step first', ...(anyNotDue ? ['Not due yet'] : []), 'On time'],
      ownedRows.map((r) => [
        r.owner_name ?? 'Not assigned yet',
        TEAM_LABELS[r.team as Team] ?? r.team,
        r.given,
        r.due,
        r.on_time,
        r.late,
        r.never,
        r.overdue,
        r.client_first,
        ...(anyNotDue ? [r.not_due] : []),
        needed(r) > 0 ? share(r.on_time, needed(r)) : '—',
      ]),
    ),
    '**Calls each person made** (every "Mark as call done", under the person who made it)',
    madeRows.length > 0
      ? table(
          ['Person', 'Calls made', 'Talked to client', 'Not picked / Call later', 'Not interested', 'Made on time'],
          madeRows.map((r) => [r.made_by_name ?? 'Unknown', r.made, r.talked, r.not_picked, r.not_interested, share(r.on_time, r.made)]),
        )
      : 'No calls were made in this period.',
    calls && calls.length > 0 ? '**The calls that became due in this period**' : null,
    calls && calls.length > 0
      ? table(
          ['Call', 'Client', 'Was due', 'First call made', 'What happened', 'Calls so far'],
          calls.map((c) => [
            taskLabel(c.kind, c.session_no, c.team),
            clientLabel(c.client_name, c.mobile_ending),
            dateTime(c.first_due_at),
            dateTime(c.first_attempt_at),
            RESPONSE_LABELS[c.response as CallResponse] ?? c.response,
            c.attempts,
          ]),
        )
      : null,
    calls && calls.length > 0 ? moreNote(calls.length, calls[0].total) : null,
    [
      'How to read this:',
      '- New calls given = calls that came into the person\'s list in the period. Became due = calls whose first due time fell in the period (a call is due 2 working hours after it starts; working hours are Monday to Saturday, 9 am to 6 pm).',
      '- Called on time = the first call was made by the due time. Never called = nobody called and the call closed later by itself. Client did the step first = the client paid, finished or booked before the call was due, so no call was needed.',
      '- On time = called on time out of the calls that needed a call (called on time + called late + never called + not called yet, overdue).',
      '- Made on time = made by the due time in force then (the first due time, or the follow-up time chosen on the call before).',
      '- The system keeps who has each client today, not who had them earlier: after "Move clients", older calls show under the new person. Calls made always stay with the person who made them.',
    ].join('\n'),
  );
}

export const getCallReport = defineTool({
  name: 'get_call_report',
  title: 'Calls: given, made and on time',
  description:
    'How the team is doing on its calls in a period: for each person, how many new calls they were given, how many became due, how many were called on time, called late, never called or are still overdue, ' +
    'and how many calls each person actually made (talked, not picked, not interested). Answers "is Reetu calling on time?", "how many calls did Reetu get and make on 4 December?". ' +
    'Name a staff member to see only their numbers together with the list of their calls. Covers coordinators (payment, assessment, booking, package calls) and CRM (welcome, reminder, session booking, instalment calls).',
  input: z.object({
    ...periodInput,
    staff: staffInput,
    team: z.enum(['coordinator', 'crm']).optional().describe('Only the calls of coordinators, or only the calls of CRM.'),
    kind: z
      .enum([...COORDINATOR_CALL_KINDS, ...CRM_CALL_KINDS])
      .optional()
      .describe('Only one kind of call. Coordinators: payment, assessment, booking, package, pending_payment. CRM: welcome, reminder, session_booking, instalment.'),
    list_calls: z.boolean().optional().describe('Also list the calls one by one (default: yes when a staff member is named, else no).'),
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_7_days');
    const s = period.start;
    const e = period.end;
    const team = args.team ?? null;
    const kind = args.kind ?? null;
    const data = await read(async (sql) => {
      const staff = await findStaff(sql, args.staff);
      const who = staff?.staff_id ?? null;
      const list = args.list_calls ?? staff !== null;
      const [owned, made, calls] = await Promise.all([
        sql<OwnedRow[]>`
          SELECT owner_id, owner_name, team,
                 (count(*) FILTER (WHERE shows_at >= ${s}::timestamptz AND shows_at < ${e}::timestamptz))::int AS given,
                 (count(*) FILTER (WHERE first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz))::int AS due,
                 (count(*) FILTER (WHERE first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz AND response = 'called_on_time'))::int AS on_time,
                 (count(*) FILTER (WHERE first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz AND response = 'called_late'))::int AS late,
                 (count(*) FILTER (WHERE first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz AND response = 'closed_after_due'))::int AS never,
                 (count(*) FILTER (WHERE first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz AND response = 'open_overdue'))::int AS overdue,
                 (count(*) FILTER (WHERE first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz AND response = 'closed_before_due'))::int AS client_first,
                 (count(*) FILTER (WHERE first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz AND response = 'open_not_due'))::int AS not_due
          FROM analysis.calls
          WHERE response <> 'no_call_due'
            AND ((shows_at >= ${s}::timestamptz AND shows_at < ${e}::timestamptz) OR (first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz))
            AND (${team}::text IS NULL OR team = ${team})
            AND (${kind}::text IS NULL OR kind = ${kind})
            AND (${who}::uuid IS NULL OR owner_id = ${who}::uuid)
          GROUP BY owner_id, owner_name, team`,
        sql<MadeRow[]>`
          SELECT made_by_id, made_by_name,
                 count(*)::int AS made,
                 (count(*) FILTER (WHERE result = 'talked'))::int AS talked,
                 (count(*) FILTER (WHERE result = 'not_picked'))::int AS not_picked,
                 (count(*) FILTER (WHERE result = 'not_interested'))::int AS not_interested,
                 (count(*) FILTER (WHERE on_time))::int AS on_time
          FROM analysis.call_attempts
          WHERE at >= ${s}::timestamptz AND at < ${e}::timestamptz
            AND (${team}::text IS NULL OR team = ${team})
            AND (${kind}::text IS NULL OR kind = ${kind})
            AND (${who}::uuid IS NULL OR made_by_id = ${who}::uuid)
          GROUP BY made_by_id, made_by_name`,
        list
          ? sql<CallRow[]>`
              SELECT kind, session_no, team, client_name, mobile_ending, first_due_at, first_attempt_at, attempts, response,
                     (count(*) OVER ())::int AS total
              FROM analysis.calls
              WHERE response <> 'no_call_due'
                AND first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz
                AND (${team}::text IS NULL OR team = ${team})
                AND (${kind}::text IS NULL OR kind = ${kind})
                AND (${who}::uuid IS NULL OR owner_id = ${who}::uuid)
              ORDER BY first_due_at, call_id
              LIMIT ${CALL_LIST}`
          : null,
      ]);
      return { staff, owned, made, calls };
    });
    return renderCallReport({ period, staff: data.staff, team, kind, owned: data.owned, made: data.made, calls: data.calls, now });
  },
});
