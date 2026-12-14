import { z } from 'zod';

import { COORDINATOR_CALL_KINDS, CRM_CALL_KINDS } from '../../calls';
import { workingMinutesBetween } from '../../follow-ups';
import { read } from '../db';
import { dateTime, nowLabel, type Period } from '../dates';
import { TEAM_LABELS, answer, choiceLabel, clientLabel, count, pageNote, reasonLabel, share, table, taskLabel, workingSpan, type StaffName, type Team } from '../format';
import { clientFilter, clientInput, findStaff, limitInput, pageInput, pageOf, periodInput, periodOf, staffInput } from './inputs';
import { defineTool } from './types';

// Every "Mark as call done": one row per call the team actually made, under the person who made it.

export interface AttemptLine {
  at: Date;
  made_by_name: string | null;
  kind: string;
  session_no: number | null;
  team: string;
  client_name: string | null;
  mobile_ending: string | null;
  attempt_no: number;
  choice: string | null;
  reason: string | null;
  follow_up_at: Date | null;
  due_before: Date | null;
  on_time: boolean | null;
}

export interface AttemptTotals {
  n: number;
  talked: number;
  not_picked: number;
  not_interested: number;
  on_time: number;
}

const RESULTS = ['talked', 'not_picked', 'not_interested'] as const;
const RESULT_WORDS: Record<(typeof RESULTS)[number], string> = { talked: 'Talked to client', not_picked: 'Not picked / Call later', not_interested: 'Not interested' };

function timing(a: AttemptLine): string {
  if (a.on_time === null || !a.due_before) return '—';
  if (a.on_time) return 'On time';
  return `Late by ${workingSpan(workingMinutesBetween(new Date(a.due_before), new Date(a.at)))}`;
}

/** Pure: the rows as an answer. */
export function renderAttempts(input: { period: Period; filters: string[]; totals: AttemptTotals; rows: AttemptLine[]; page: number; limit: number; now: Date }): string {
  const { period, filters, totals, rows, page, limit, now } = input;
  const head = `**Calls made** · ${period.label}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  if (totals.n === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No call was made that matches.');
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(totals.n, 'call')} made**: ${totals.talked} talked to client, ${totals.not_picked} not picked / call later, ${totals.not_interested} not interested. Made on time: ${share(totals.on_time, totals.n)}.`,
    rows.length > 0
      ? table(
          ['Made at', 'Made by', 'Call', 'Client', 'Try', 'Choice', 'Reason', 'Follow-up set for', 'Was due by', 'Timing'],
          rows.map((a) => [
            dateTime(a.at),
            a.made_by_name ?? 'Unknown',
            taskLabel(a.kind, a.session_no, a.team),
            clientLabel(a.client_name, a.mobile_ending),
            a.attempt_no,
            choiceLabel(a.choice),
            a.reason ? reasonLabel(a.reason) : '—',
            dateTime(a.follow_up_at),
            dateTime(a.due_before),
            timing(a),
          ]),
        )
      : null,
    pageNote(rows.length, totals.n, page, limit),
    '"Try" = the 1st, 2nd, 3rd … call on the same call. "Was due by" = the due time in force then: the call\'s first due time, or the follow-up time chosen on the call before. Lateness is counted in working time (Monday to Saturday, 9 am to 6 pm). The note typed with a call is not shown.',
  );
}

export const listCallAttempts = defineTool({
  name: 'list_call_attempts',
  title: 'Calls made, one by one',
  description:
    'Lists every call the team actually made ("Mark as call done"), newest first: when, who made it, which call and client, the choice (Talked to client, Not picked / Call later, Not interested), the fixed reason, the follow-up time set, ' +
    'the time it was due by, and whether it was on time or how late. Filter by period, the person who made it, team, kind, choice, on time or late, or client. ' +
    'Answers "what calls did Reetu make yesterday?", "which calls were made late this week?", "how often was this client called?".',
  input: z.object({
    ...periodInput,
    staff: staffInput.describe('Only the calls this staff member made, by name.'),
    team: z.enum(['coordinator', 'crm']).optional().describe('Only coordinators\' calls, or only CRM calls.'),
    kind: z
      .enum([...COORDINATOR_CALL_KINDS, ...CRM_CALL_KINDS])
      .optional()
      .describe('Only one kind of call. Coordinators: payment, assessment, booking, package, pending_payment. CRM: welcome, reminder, session_booking, instalment.'),
    choice: z.enum(RESULTS).optional().describe('Only calls with this choice: talked, not_picked (Not picked / Call later) or not_interested.'),
    on_time: z.boolean().optional().describe('true = only calls made on time; false = only calls made late.'),
    client: clientInput,
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_7_days');
    const s = period.start;
    const e = period.end;
    const team = args.team ?? null;
    const kind = args.kind ?? null;
    const result = args.choice ?? null;
    const timely = args.on_time ?? null;
    const who = clientFilter(args.client);
    const name = who.name;
    const ending = who.ending;
    const { limit, page, offset } = pageOf(args);
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const maker = staff?.staff_id ?? null;
      const [totals, rows] = await Promise.all([
        sql<AttemptTotals[]>`
          SELECT count(*)::int AS n,
                 (count(*) FILTER (WHERE result = 'talked'))::int AS talked,
                 (count(*) FILTER (WHERE result = 'not_picked'))::int AS not_picked,
                 (count(*) FILTER (WHERE result = 'not_interested'))::int AS not_interested,
                 (count(*) FILTER (WHERE on_time))::int AS on_time
          FROM analysis.call_attempts
          WHERE at >= ${s}::timestamptz AND at < ${e}::timestamptz
            AND (${team}::text IS NULL OR team = ${team})
            AND (${kind}::text IS NULL OR kind = ${kind})
            AND (${maker}::uuid IS NULL OR made_by_id = ${maker}::uuid)
            AND (${result}::text IS NULL OR result = ${result})
            AND (${timely}::boolean IS NULL OR on_time = ${timely}::boolean)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})`,
        sql<AttemptLine[]>`
          SELECT at, made_by_name, kind, session_no, team, client_name, mobile_ending, attempt_no, choice, reason, follow_up_at, due_before, on_time
          FROM analysis.call_attempts
          WHERE at >= ${s}::timestamptz AND at < ${e}::timestamptz
            AND (${team}::text IS NULL OR team = ${team})
            AND (${kind}::text IS NULL OR kind = ${kind})
            AND (${maker}::uuid IS NULL OR made_by_id = ${maker}::uuid)
            AND (${result}::text IS NULL OR result = ${result})
            AND (${timely}::boolean IS NULL OR on_time = ${timely}::boolean)
            AND (${name}::text IS NULL OR client_name ILIKE ${name})
            AND (${ending}::text IS NULL OR mobile_ending = ${ending})
          ORDER BY at DESC, attempt_id
          LIMIT ${limit} OFFSET ${offset}`,
      ]);
      return { staff, totals: totals[0] ?? { n: 0, talked: 0, not_picked: 0, not_interested: 0, on_time: 0 }, rows };
    });
    const filters = [
      data.staff ? `made by ${data.staff.name}` : null,
      team ? TEAM_LABELS[team as Team] : null,
      kind ? taskLabel(kind, null, 'coordinator') : null,
      result ? RESULT_WORDS[result] : null,
      timely === true ? 'on time only' : timely === false ? 'late only' : null,
      who.text,
    ].filter((f): f is string => f !== null);
    return renderAttempts({ period, filters, totals: data.totals, rows: data.rows, page, limit, now });
  },
});
