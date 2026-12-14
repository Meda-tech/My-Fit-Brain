import { z } from 'zod';

import { COORDINATOR_CALL_KINDS, CRM_CALL_KINDS } from '../../calls';
import { lateText, workingMinutesBetween } from '../../follow-ups';
import { read } from '../db';
import { dateTime, nowLabel, resolvePeriod, type Period } from '../dates';
import { RESPONSES, RESPONSE_LABELS, TEAM_LABELS, answer, choiceLabel, clientLabel, closedHow, count, pageNote, table, taskLabel, type CallResponse, type StaffName, type Team } from '../format';
import { clientFilter, clientInput, findStaff, limitInput, pageInput, pageOf, periodInput, staffInput } from './inputs';
import { AskAgain, defineTool } from './types';

// The team's calls one by one: the calls the system gave (one per step a client has not done), not the attempts.
// A call placed in a period = its FIRST due time is in it (the same date the call report counts "became due" on).

export interface CallLine {
  kind: string;
  session_no: number | null;
  team: string;
  owner_name: string | null;
  client_name: string | null;
  mobile_ending: string | null;
  status: string;
  outcome: string | null;
  first_due_at: Date | null;
  due_at: Date | null;
  closed_at: Date | null;
  attempts: number;
  last_attempt_at: Date | null;
  last_choice: string | null;
  response: string;
  late_now: boolean;
}

export interface CallTotals {
  n: number;
  open: number;
  late: number;
  never_called: number;
}

function state(c: CallLine, now: Date): string {
  if (c.status === 'open') {
    if (c.late_now && c.due_at) return `Open · ${lateText(workingMinutesBetween(new Date(c.due_at), now))}`;
    return c.due_at ? `Open · due ${dateTime(c.due_at)}` : 'Open';
  }
  return `Closed ${dateTime(c.closed_at)}: ${closedHow(c.kind, c.outcome)}`;
}

/** Pure: the rows as an answer. */
export function renderCalls(input: { period: Period | null; filters: string[]; totals: CallTotals; rows: CallLine[]; page: number; limit: number; now: Date }): string {
  const { period, filters, totals, rows, page, limit, now } = input;
  const head = `**Calls**${period ? ` · first due in ${period.label}` : ''}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  if (totals.n === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No call matches.');
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(totals.n, 'call')}**: ${totals.open} open (${totals.late} late right now), ${totals.n - totals.open} closed. Never called at all: ${totals.never_called}.`,
    rows.length > 0
      ? table(
          ['Call', 'Client', 'Whose', 'First due', 'Now', 'Calls made', 'Last call', 'By its first due time'],
          rows.map((c) => [
            taskLabel(c.kind, c.session_no, c.team),
            clientLabel(c.client_name, c.mobile_ending),
            c.owner_name ?? 'Not assigned yet',
            dateTime(c.first_due_at),
            state(c, now),
            c.attempts,
            c.last_attempt_at ? `${dateTime(c.last_attempt_at)} · ${choiceLabel(c.last_choice)}` : '—',
            RESPONSE_LABELS[c.response as CallResponse] ?? c.response,
          ]),
        )
      : null,
    pageNote(rows.length, totals.n, page, limit),
    '"Whose" is who has the client today. A call closes by itself when the client does the step; the team only marks the calls they make. Lateness is counted in working time (Monday to Saturday, 9 am to 6 pm). For every single call made, use list_call_attempts.',
  );
}

export const listCalls = defineTool({
  name: 'list_calls',
  title: 'Calls, one by one',
  description:
    'Lists the calls the system gave the team, one row per call: which call, the client, whose it is, when it was first due, whether it is open (and how late) or how it closed, how many times it was called and the last call. ' +
    'Filter by period (first due time), staff member, team, kind of call, open or closed, late right now, what happened by the due time, or client. ' +
    'Answers "which calls is Reetu late on?", "which calls were never made last week?", "show the open package calls". For the numbers per person use get_call_report.',
  input: z.object({
    ...periodInput,
    staff: staffInput,
    team: z.enum(['coordinator', 'crm']).optional().describe('Only the calls of coordinators, or only the calls of CRM.'),
    kind: z
      .enum([...COORDINATOR_CALL_KINDS, ...CRM_CALL_KINDS])
      .optional()
      .describe('Only one kind of call. Coordinators: payment, assessment, booking, package, pending_payment. CRM: welcome, reminder, session_booking, instalment.'),
    status: z.enum(['open', 'closed']).optional().describe('Only open calls (still to be handled) or only closed ones.'),
    late_now: z.boolean().optional().describe('true = only calls that are open and past their due time right now.'),
    response: z
      .enum(RESPONSES)
      .optional()
      .describe('What happened by the first due time: called_on_time, called_late, closed_before_due (the client did the step first), closed_after_due (never called), open_overdue, open_not_due, no_call_due (closed by a rule, never due).'),
    client: clientInput,
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    // Open and late calls are asked about "right now": no period unless one is given. Everything else: the last 7 days.
    const rightNow = args.status === 'open' || args.late_now === true || args.response === 'open_overdue' || args.response === 'open_not_due';
    const givenDates = args.period !== undefined || args.from !== undefined || args.to !== undefined;
    let period: Period | null = null;
    if (givenDates || !rightNow) {
      const result = resolvePeriod(args, now, 'last_7_days');
      if (!result.ok) throw new AskAgain(result.error);
      period = result.period;
    }
    const s = period?.start ?? null;
    const e = period?.end ?? null;
    const team = args.team ?? null;
    const kind = args.kind ?? null;
    const status = args.status ?? null;
    const late = args.late_now ?? null;
    const response = args.response ?? null;
    const hidden = response === 'no_call_due';
    const who = clientFilter(args.client);
    const name = who.name;
    const ending = who.ending;
    const { limit, page, offset } = pageOf(args);
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const owner = staff?.staff_id ?? null;
      const [totals, rows] = await Promise.all([
        sql<CallTotals[]>`
          SELECT count(*)::int AS n,
                 (count(*) FILTER (WHERE status = 'open'))::int AS open,
                 (count(*) FILTER (WHERE late_now))::int AS late,
                 (count(*) FILTER (WHERE response IN ('closed_after_due', 'open_overdue')))::int AS never_called
          FROM analysis.calls
          WHERE (${hidden}::boolean OR response <> 'no_call_due')
            AND (${s}::timestamptz IS NULL OR (first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz))
            AND (${team}::text IS NULL OR team = ${team})
            AND (${kind}::text IS NULL OR kind = ${kind})
            AND (${owner}::uuid IS NULL OR owner_id = ${owner}::uuid)
            AND (${status}::text IS NULL OR status = ${status})
            AND (${late}::boolean IS NULL OR late_now = ${late}::boolean)
            AND (${response}::text IS NULL OR response = ${response})
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})`,
        sql<CallLine[]>`
          SELECT kind, session_no, team, owner_name, client_name, mobile_ending, status, outcome, first_due_at, due_at, closed_at,
                 attempts, last_attempt_at, last_choice, response, late_now
          FROM analysis.calls
          WHERE (${hidden}::boolean OR response <> 'no_call_due')
            AND (${s}::timestamptz IS NULL OR (first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz))
            AND (${team}::text IS NULL OR team = ${team})
            AND (${kind}::text IS NULL OR kind = ${kind})
            AND (${owner}::uuid IS NULL OR owner_id = ${owner}::uuid)
            AND (${status}::text IS NULL OR status = ${status})
            AND (${late}::boolean IS NULL OR late_now = ${late}::boolean)
            AND (${response}::text IS NULL OR response = ${response})
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})
          ORDER BY CASE WHEN ${rightNow}::boolean THEN due_at END ASC NULLS LAST, first_due_at DESC NULLS LAST, call_id
          LIMIT ${limit} OFFSET ${offset}`,
      ]);
      return { staff, totals: totals[0] ?? { n: 0, open: 0, late: 0, never_called: 0 }, rows };
    });
    const filters = [
      data.staff ? data.staff.name : null,
      team ? TEAM_LABELS[team as Team] : null,
      kind ? taskLabel(kind, null, 'coordinator') : null,
      status ? (status === 'open' ? 'open only' : 'closed only') : null,
      late === true ? 'late right now' : late === false ? 'not late' : null,
      response ? (RESPONSE_LABELS[response] ?? response) : null,
      who.text,
    ].filter((f): f is string => f !== null);
    return renderCalls({ period, filters, totals: data.totals, rows: data.rows, page, limit, now });
  },
});
