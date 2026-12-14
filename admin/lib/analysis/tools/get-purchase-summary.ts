import { z } from 'zod';

import { read } from '../db';
import { bucketLabel, bucketOf, nowLabel, type Period } from '../dates';
import { PURCHASE_STATUS_WORDS, STAGES_NOW, answer, count, rupees, stageLabel, table, type StaffName } from '../format';
import { assessmentInput, assessmentOf, findStaff, periodInput, periodOf, staffAs } from './inputs';
import { defineTool } from './types';

// "How many are at each stage right now": the rows of Admin → Purchases, counted in groups.

export interface SummaryRow {
  status: string;
  stage_now: string;
  not_interested: boolean;
  assessment_code: string;
  coordinator_name: string | null;
  source: string;
  is_open: boolean;
  amount_paise: number;
  at: Date;
}

export const SUMMARY_GROUPS = ['stage', 'status', 'assessment', 'coordinator', 'source', 'month'] as const;
export type SummaryGroup = (typeof SUMMARY_GROUPS)[number];

const GROUP_HEAD: Record<SummaryGroup, string> = {
  stage: 'Stands at',
  status: 'Status',
  assessment: 'Assessment',
  coordinator: 'Coordinator',
  source: 'Came through',
  month: 'Month',
};
/** The heading: "Purchases by where they stand". */
const HEAD_BY: Record<SummaryGroup, string> = {
  stage: 'where they stand',
  status: 'status',
  assessment: 'assessment',
  coordinator: 'coordinator',
  source: 'how they came',
  month: 'month',
};
const SOURCE_WORDS: Record<string, string> = { pay_page: 'Pay page', manual: 'Manual payment' };
const STATUS_ORDER = ['paid', 'not_paid', 'refunded', 'cancelled'];

/** Pure: the rows counted in groups. */
export function renderPurchaseSummary(input: { period: Period; groupBy: SummaryGroup; filters: string[]; rows: SummaryRow[]; cut: boolean; now: Date }): string {
  const { period, groupBy, filters, rows, cut, now } = input;
  const head = `**Purchases by ${HEAD_BY[groupBy]}** · ${period.label}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  if (rows.length === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No purchases or tries match.');

  const keyOf = (r: SummaryRow): string => {
    switch (groupBy) {
      case 'stage':
        return r.not_interested ? 'not_interested' : r.stage_now;
      case 'status':
        return r.status;
      case 'assessment':
        return r.assessment_code;
      case 'coordinator':
        return r.coordinator_name ?? 'Not assigned yet';
      case 'source':
        return r.source;
      case 'month':
        return bucketOf(r.at, 'month');
    }
  };
  const groups = new Map<string, SummaryRow[]>();
  for (const r of rows) groups.set(keyOf(r), [...(groups.get(keyOf(r)) ?? []), r]);

  const order = (a: string, b: string): number => {
    if (groupBy === 'stage') {
      const at = (k: string) => (k === 'not_interested' ? STAGES_NOW.length : (STAGES_NOW as readonly string[]).indexOf(k));
      return at(a) - at(b);
    }
    if (groupBy === 'status') return STATUS_ORDER.indexOf(a) - STATUS_ORDER.indexOf(b);
    if (groupBy === 'month') return a.localeCompare(b);
    return (groups.get(b)?.length ?? 0) - (groups.get(a)?.length ?? 0) || a.localeCompare(b);
  };
  const name = (k: string): string => {
    if (groupBy === 'stage') return k === 'not_interested' ? 'Not interested' : stageLabel(k);
    if (groupBy === 'status') return PURCHASE_STATUS_WORDS[k] ?? k;
    if (groupBy === 'source') return SOURCE_WORDS[k] ?? k;
    if (groupBy === 'month') return bucketLabel(k, 'month');
    return k;
  };
  const line = (label: string, list: SummaryRow[]) => {
    const paid = list.filter((r) => r.status === 'paid');
    return [
      label,
      list.length,
      paid.length,
      list.filter((r) => r.status === 'not_paid').length,
      list.filter((r) => r.not_interested).length,
      list.filter((r) => r.is_open && r.stage_now !== 'before_system').length,
      rupees(paid.reduce((a, r) => a + r.amount_paise, 0)),
    ];
  };

  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    table(
      [GROUP_HEAD[groupBy], 'Rows', 'Paid', 'Not paid (tries)', 'Not interested', 'Journey still open', 'Paid for assessments'],
      [...[...groups.keys()].sort(order).map((k) => line(name(k), groups.get(k) ?? [])), line('**Total**', rows)],
    ),
    cut ? 'There are more rows than one answer can count; ask for a shorter period.' : null,
    `${count(rows.length, 'row')} = every assessment purchase and open try placed in the period (the day it was paid, else the day of the first try). "Stands at" is where each one is today. "Journey still open" = paid and still moving towards a package (purchases from before the system were not followed up here and are not counted as open). "Paid for assessments" leaves out refunded and cancelled purchases and package money.`,
  );
}

const SUMMARY_MAX = 30_000;

export const getPurchaseSummary = defineTool({
  name: 'get_purchase_summary',
  title: 'Purchases counted by stage, status or person',
  description:
    'Counts assessment purchases and tries in groups: by the stage they stand at today (default), by status, assessment, coordinator, source (pay page / manual payment) or month. ' +
    'For each group: rows, paid, not paid, Not interested, journeys still open, and the amount paid. Answers "how many are at each stage right now?", "how many are in Not interested?", "how many clients does each coordinator have at which point?". ' +
    'Without dates it covers everything since the start. Use list_purchases to see the people behind a number.',
  input: z.object({
    group_by: z.enum(SUMMARY_GROUPS).optional().describe('What to count by: stage (default), status, assessment, coordinator, source or month.'),
    ...periodInput,
    status: z.enum(['paid', 'not_paid', 'refunded', 'cancelled']).optional().describe('Only rows with this status. not_paid = tried on the pay page, not paid.'),
    assessment: assessmentInput,
    coordinator: z.string().max(80).optional().describe('Only the clients of this coordinator, by name.'),
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'all_time');
    const s = period.start;
    const e = period.end;
    const status = args.status ?? null;
    const code = assessmentOf(args.assessment);
    const max = SUMMARY_MAX;
    const data = await read(async (sql) => {
      const coordinator: StaffName | null = await findStaff(sql, args.coordinator);
      staffAs(coordinator, ['coordinator'], 'a coordinator');
      const who = coordinator?.staff_id ?? null;
      const rows = await sql<SummaryRow[]>`
        SELECT status, stage_now, (not_interested_at IS NOT NULL) AS not_interested, assessment_code, coordinator_name, source,
               is_open, amount_paise, coalesce(paid_at, first_tried_at) AS at
        FROM analysis.purchases
        WHERE coalesce(paid_at, first_tried_at) >= ${s}::timestamptz AND coalesce(paid_at, first_tried_at) < ${e}::timestamptz
          AND (${status}::text IS NULL OR status = ${status})
          AND (${code}::text IS NULL OR upper(assessment_code) = ${code})
          AND (${who}::uuid IS NULL OR coordinator_id = ${who}::uuid)
        LIMIT ${max}`;
      return { coordinator, rows };
    });
    const filters = [
      status ? PURCHASE_STATUS_WORDS[status] : null,
      code ? `assessment: ${code}` : null,
      data.coordinator ? `coordinator: ${data.coordinator.name}` : null,
    ].filter((f): f is string => f !== null);
    return renderPurchaseSummary({ period, groupBy: args.group_by ?? 'stage', filters, rows: data.rows, cut: data.rows.length >= SUMMARY_MAX, now });
  },
});
