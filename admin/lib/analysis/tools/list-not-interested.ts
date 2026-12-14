import { z } from 'zod';

import { CALL_REASONS } from '../../calls';
import { read } from '../db';
import { dateTime, nowLabel, type Period } from '../dates';
import { answer, callKindLabel, clientLabel, count, pageNote, reasonLabel, table, tally, type StaffName } from '../format';
import { assessmentInput, assessmentOf, findStaff, limitInput, pageInput, pageOf, periodInput, periodOf, staffAs } from './inputs';
import { defineTool } from './types';

// Everyone marked Not interested: an unpaid try closed that way on the Payment call, or a paid purchase finished
// that way on an Assessment, Booking, Package or Pending payment call. The reason is the fixed choice, never a note.

export interface GoneRow {
  purchase_id: string;
  client_name: string | null;
  mobile_ending: string | null;
  assessment_code: string;
  status: string;
  coordinator_name: string | null;
  not_interested_at: string;
  not_interested_on: Date;
}

export interface GoneAttempt {
  purchase_id: string;
  kind: string;
  at: Date;
  made_by_name: string | null;
  reason: string | null;
  attempt_no: number;
}

export interface GoneLine extends GoneRow {
  reason: string | null;
  marked_by: string | null;
  calls_before: number | null;
}

const NI_CALLS = ['payment', 'assessment', 'booking', 'package', 'pending_payment'] as const;

/** Pure: each Not interested purchase with the call attempt that marked it (the latest one on that kind of call). */
export function joinNotInterested(rows: GoneRow[], attempts: GoneAttempt[]): GoneLine[] {
  const latest = new Map<string, GoneAttempt>();
  for (const a of attempts) {
    const key = `${a.purchase_id}:${a.kind}`;
    const held = latest.get(key);
    if (!held || held.at.getTime() < a.at.getTime()) latest.set(key, a);
  }
  return rows.map((r) => {
    const a = latest.get(`${r.purchase_id}:${r.not_interested_at}`);
    return { ...r, reason: a?.reason ?? null, marked_by: a?.made_by_name ?? null, calls_before: a ? Math.max(a.attempt_no - 1, 0) : null };
  });
}

/** Pure: the lines as an answer. */
export function renderNotInterested(input: { period: Period; filters: string[]; lines: GoneLine[]; page: number; limit: number; cut: boolean; now: Date }): string {
  const { period, filters, lines, page, limit, cut, now } = input;
  const head = `**Marked Not interested** · ${period.label}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  if (lines.length === 0) return answer(head, `As of ${nowLabel(now)}.`, 'Nobody was marked Not interested here.');
  const shown = lines.slice((page - 1) * limit, page * limit);
  const paid = lines.filter((l) => l.status !== 'not_paid').length;
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(lines.length, 'purchase')}** marked Not interested: ${lines.length - paid} before paying (on the Payment call), ${paid} after paying.`,
    table(['Reason', 'Count'], tally(lines, (l) => reasonLabel(l.reason)).map(([k, n]) => [k === '—' ? 'Not kept' : k, n])),
    table(['At which call', 'Count'], tally(lines, (l) => callKindLabel(l.not_interested_at))),
    table(['Marked by', 'Count'], tally(lines, (l) => l.marked_by ?? 'Not kept')),
    shown.length > 0
      ? table(
          ['Marked on', 'Client', 'Assessment', 'At which call', 'Reason', 'Marked by', 'Calls made before', 'Coordinator'],
          shown.map((l) => [
            dateTime(l.not_interested_on),
            clientLabel(l.client_name, l.mobile_ending),
            l.assessment_code,
            callKindLabel(l.not_interested_at),
            reasonLabel(l.reason),
            l.marked_by ?? '—',
            l.calls_before ?? '—',
            l.coordinator_name ?? 'Not assigned yet',
          ]),
        )
      : null,
    pageNote(shown.length, lines.length, page, limit),
    cut ? 'There are more than one answer can read; ask for a shorter period.' : null,
    'Not interested can be marked only after at least 2 calls on the same call. The reason is the fixed choice made then (Too costly, Not now, Wrong number, Other); what the staff member typed as a note is not shown. A person who tries to pay again later leaves this list.',
  );
}

const GONE_MAX = 5_000;

export const listNotInterested = defineTool({
  name: 'list_not_interested',
  title: 'Marked Not interested',
  description:
    'Everyone the team marked Not interested: at which call (Payment, Assessment, Booking, Package, Pending payment), the reason chosen (Too costly, Not now, Wrong number, Other), who marked it, when, and how many calls were made first. ' +
    'With totals by reason, by call and by person. Answers "how many are in Not interested?", "why are people saying no?", "who marks the most Not interested?". Without dates it covers everything since the start.',
  input: z.object({
    ...periodInput,
    at_call: z.enum(NI_CALLS).optional().describe('Only those marked at this call: payment (before paying), assessment, booking, package or pending_payment.'),
    reason: z.enum(CALL_REASONS).optional().describe('Only this reason: too_costly, not_now, wrong_number or other.'),
    coordinator: z.string().max(80).optional().describe('Only the clients of this coordinator, by name.'),
    assessment: assessmentInput,
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'all_time');
    const s = period.start;
    const e = period.end;
    const kind = args.at_call ?? null;
    const code = assessmentOf(args.assessment);
    const max = GONE_MAX;
    const { limit, page } = pageOf(args);
    const data = await read(async (sql) => {
      const coordinator: StaffName | null = await findStaff(sql, args.coordinator);
      staffAs(coordinator, ['coordinator'], 'a coordinator');
      const who = coordinator?.staff_id ?? null;
      const [rows, attempts] = await Promise.all([
        sql<GoneRow[]>`
          SELECT purchase_id, client_name, mobile_ending, assessment_code, status, coordinator_name, not_interested_at, not_interested_on
          FROM analysis.purchases
          WHERE not_interested_at IS NOT NULL
            AND not_interested_on >= ${s}::timestamptz AND not_interested_on < ${e}::timestamptz
            AND (${kind}::text IS NULL OR not_interested_at = ${kind})
            AND (${code}::text IS NULL OR upper(assessment_code) = ${code})
            AND (${who}::uuid IS NULL OR coordinator_id = ${who}::uuid)
          ORDER BY not_interested_on DESC, purchase_id
          LIMIT ${max}`,
        sql<GoneAttempt[]>`
          SELECT purchase_id, kind, at, made_by_name, reason, attempt_no
          FROM analysis.call_attempts
          WHERE result = 'not_interested' AND team = 'coordinator'
          ORDER BY at DESC
          LIMIT ${max}`,
      ]);
      return { coordinator, rows, attempts };
    });
    const all = joinNotInterested(data.rows, data.attempts);
    const lines = args.reason ? all.filter((l) => l.reason === args.reason) : all;
    const filters = [
      kind ? `at the ${callKindLabel(kind)}` : null,
      args.reason ? `reason: ${reasonLabel(args.reason)}` : null,
      data.coordinator ? `coordinator: ${data.coordinator.name}` : null,
      code ? `assessment: ${code}` : null,
    ].filter((f): f is string => f !== null);
    return renderNotInterested({ period, filters, lines, page, limit, cut: data.rows.length >= GONE_MAX, now });
  },
});
