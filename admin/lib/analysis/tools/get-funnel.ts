import { z } from 'zod';

import { read } from '../db';
import { bucketLabel, bucketOf, nowLabel, type Period } from '../dates';
import { answer, count, median, pct, spanText, table, type StaffName } from '../format';
import { assessmentInput, assessmentOf, findStaff, periodInput, periodOf, staffAs } from './inputs';
import { defineTool } from './types';

// "How many came and how far did they get": the people who tried (or paid) in a period, followed step by step.
// One row of analysis.purchases = one journey of one person for one assessment.

export interface FunnelRow {
  assessment_code: string;
  coordinator_name: string | null;
  source: string;
  status: string;
  before_system: boolean;
  is_open: boolean;
  not_interested: boolean;
  first_tried_at: Date;
  paid_at: Date | null;
  logged_in_at: Date | null;
  assessment_started_at: Date | null;
  assessment_completed_at: Date | null;
  presentation_booked_at: Date | null;
  presentation_done_at: Date | null;
  package_first_paid_at: Date | null;
  package_started_at: Date | null;
  package_fully_paid: boolean;
}

interface Step {
  key: string;
  label: string;
  /** When the journey reached the step (null = not yet, or the step keeps no time). */
  at: (r: FunnelRow) => Date | null;
  /** Reached, also when no time is kept. */
  reached: (r: FunnelRow) => boolean;
}

const has = (pick: (r: FunnelRow) => Date | null): Pick<Step, 'at' | 'reached'> => ({ at: pick, reached: (r) => pick(r) !== null });

export const FUNNEL_STEPS: readonly Step[] = [
  { key: 'tried', label: 'Tried to pay', at: (r) => r.first_tried_at, reached: () => true },
  { key: 'paid', label: 'Paid', ...has((r) => r.paid_at) },
  { key: 'logged_in', label: 'Logged in', ...has((r) => r.logged_in_at) },
  { key: 'started', label: 'Started the assessment', ...has((r) => r.assessment_started_at) },
  { key: 'completed', label: 'Completed the assessment', ...has((r) => r.assessment_completed_at) },
  { key: 'booked', label: 'Report presentation booked', ...has((r) => r.presentation_booked_at) },
  { key: 'presented', label: 'Report presentation done', ...has((r) => r.presentation_done_at) },
  { key: 'package_paid', label: 'First package payment', ...has((r) => r.package_first_paid_at) },
  { key: 'package_started', label: 'Package started (with CRM)', ...has((r) => r.package_started_at) },
  { key: 'fully_paid', label: 'Package fully paid', at: () => null, reached: (r) => r.package_fully_paid },
];

/** The steps shown in the split table (the full list would not fit). */
const SPLIT_STEPS = ['tried', 'paid', 'completed', 'presented', 'package_started'];

export const FUNNEL_SPLITS = ['assessment', 'coordinator', 'month', 'source'] as const;
export type FunnelSplit = (typeof FUNNEL_SPLITS)[number];

const SOURCE_WORDS: Record<string, string> = { pay_page: 'Pay page', manual: 'Manual payment' };

/** How far a journey got: the index of the last step it reached (a later step counts for the ones before it). */
function furthest(r: FunnelRow, steps: readonly Step[]): number {
  for (let i = steps.length - 1; i >= 0; i -= 1) if (steps[i].reached(r)) return i;
  return 0;
}

/** Pure: the journeys as an answer. */
export function renderFunnel(input: {
  period: Period;
  countFrom: 'tried' | 'paid';
  filters: string[];
  rows: FunnelRow[];
  leftOut: number;
  splitBy: FunnelSplit | null;
  cut: boolean;
  now: Date;
}): string {
  const { period, countFrom, filters, rows, leftOut, splitBy, cut, now } = input;
  const steps = countFrom === 'paid' ? FUNNEL_STEPS.slice(1) : FUNNEL_STEPS;
  const who = countFrom === 'paid' ? 'paid' : 'first tried to pay';
  const head = `**How far people got** · journeys that ${who} in ${period.label}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  const beforeNote = leftOut > 0 ? `${count(leftOut, 'journey')} from before the system ${leftOut === 1 ? 'is' : 'are'} left out (not followed up here). Ask with "include_before_system": true to count them.` : null;
  if (rows.length === 0) return answer(head, `As of ${nowLabel(now)}.`, `No journey ${who} in this period.`, beforeNote);

  const reach = rows.map((r) => furthest(r, steps));
  const reached = steps.map((_s, i) => reach.filter((x) => x >= i).length);
  const usual = steps.map((step, i) => {
    if (i === 0) return '—';
    const gaps: number[] = [];
    for (const r of rows) {
      const a = steps[i - 1].at(r);
      const b = step.at(r);
      if (a && b && b.getTime() >= a.getTime()) gaps.push(b.getTime() - a.getTime());
    }
    return gaps.length > 0 ? spanText(median(gaps)) : '—';
  });

  const gone = rows.filter((r) => r.not_interested).length;
  const ended = rows.filter((r) => r.status === 'refunded' || r.status === 'cancelled').length;
  const moving = rows.filter((r) => !r.not_interested && (r.status === 'not_paid' || r.is_open)).length;

  let split: string | null = null;
  if (splitBy) {
    const keyOf = (r: FunnelRow): string =>
      splitBy === 'assessment'
        ? r.assessment_code
        : splitBy === 'coordinator'
          ? (r.coordinator_name ?? 'Not assigned yet')
          : splitBy === 'source'
            ? (SOURCE_WORDS[r.source] ?? r.source)
            : bucketOf((countFrom === 'paid' ? r.paid_at : null) ?? r.first_tried_at, 'month');
    const groups = new Map<string, number[]>();
    rows.forEach((r, i) => {
      const key = keyOf(r);
      groups.set(key, [...(groups.get(key) ?? []), reach[i]]);
    });
    const shown = steps.filter((s) => SPLIT_STEPS.includes(s.key));
    const keys = [...groups.keys()].sort((a, b) => (splitBy === 'month' ? a.localeCompare(b) : (groups.get(b)?.length ?? 0) - (groups.get(a)?.length ?? 0) || a.localeCompare(b)));
    split = table(
      [splitBy === 'month' ? 'Month' : splitBy === 'assessment' ? 'Assessment' : splitBy === 'coordinator' ? 'Coordinator' : 'Came through', ...shown.map((s) => s.label)],
      keys.map((key) => {
        const list = groups.get(key) ?? [];
        return [splitBy === 'month' ? bucketLabel(key, 'month') : key, ...shown.map((s) => list.filter((x) => x >= steps.indexOf(s)).length)];
      }),
    );
  }

  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    table(
      ['Step', 'Reached it', `Of all ${rows.length}`, 'Of the step before', 'Usual time from the step before'],
      steps.map((s, i) => [s.label, reached[i], pct(reached[i], rows.length), i === 0 ? '—' : pct(reached[i], reached[i - 1]), usual[i]]),
    ),
    `Of these ${count(rows.length, 'journey')}: ${moving} still moving, ${gone} marked Not interested, ${ended} refunded or cancelled; the rest finished their steps.`,
    split ? `**Split by ${splitBy}** (how many reached each step)` : null,
    split,
    beforeNote,
    cut ? 'There are more journeys in this period than one answer can follow; ask for a shorter period.' : null,
    'How to read this: one journey = one person and one assessment. A journey that reached a later step counts for the steps before it. "Usual time" is the middle value (half were faster, half slower), in clock time. The newest journeys have had less time to move on, so their later steps fill up over the coming days.',
  );
}

const FUNNEL_MAX = 20_000;

export const getFunnel = defineTool({
  name: 'get_funnel',
  title: 'How far people got (funnel)',
  description:
    'Follows the people who tried to pay (or who paid) in a period through every step: paid, logged in, started and completed the assessment, report presentation booked and done, first package payment, package started, fully paid. ' +
    'For each step: how many reached it, the share of all and of the step before, and the usual time it took. Answers "how many came and how far did they get?", "where do we lose people?", "how long from payment to presentation?". ' +
    'Can be split by assessment, coordinator, month or how they came (pay page / manual payment).',
  input: z.object({
    ...periodInput,
    count_from: z
      .enum(['tried', 'paid'])
      .optional()
      .describe('Who to follow: "tried" = everyone who first tried to pay in the period (default), "paid" = only those who paid in the period.'),
    assessment: assessmentInput,
    coordinator: z.string().max(80).optional().describe('Only the clients of this coordinator, by name.'),
    split_by: z.enum(FUNNEL_SPLITS).optional().describe('Also show the main steps per assessment, coordinator, month, or source (pay page / manual payment).'),
    include_before_system: z.boolean().optional().describe('true = also count purchases paid before the team used this system (default: left out, they were not followed up here).'),
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_30_days');
    const s = period.start;
    const e = period.end;
    const byPaid = args.count_from === 'paid';
    const code = assessmentOf(args.assessment);
    const max = FUNNEL_MAX;
    const data = await read(async (sql) => {
      const coordinator: StaffName | null = await findStaff(sql, args.coordinator);
      staffAs(coordinator, ['coordinator'], 'a coordinator');
      const who = coordinator?.staff_id ?? null;
      const rows = await sql<FunnelRow[]>`
        SELECT assessment_code, coordinator_name, source, status, before_system, is_open,
               (not_interested_at IS NOT NULL) AS not_interested,
               first_tried_at, paid_at, logged_in_at, assessment_started_at, assessment_completed_at,
               presentation_booked_at, presentation_done_at, package_first_paid_at, package_started_at, package_fully_paid
        FROM analysis.purchases
        WHERE ((${byPaid}::boolean AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz)
            OR (NOT ${byPaid}::boolean AND first_tried_at >= ${s}::timestamptz AND first_tried_at < ${e}::timestamptz))
          AND (${code}::text IS NULL OR upper(assessment_code) = ${code})
          AND (${who}::uuid IS NULL OR coordinator_id = ${who}::uuid)
        ORDER BY first_tried_at, purchase_id
        LIMIT ${max}`;
      return { coordinator, rows };
    });
    const everything = args.include_before_system === true;
    const rows = everything ? data.rows : data.rows.filter((r) => !r.before_system);
    const filters = [code ? `assessment: ${code}` : null, data.coordinator ? `coordinator: ${data.coordinator.name}` : null].filter((f): f is string => f !== null);
    return renderFunnel({
      period,
      countFrom: byPaid ? 'paid' : 'tried',
      filters,
      rows,
      leftOut: data.rows.length - rows.length,
      splitBy: args.split_by ?? null,
      cut: data.rows.length >= FUNNEL_MAX,
      now,
    });
  },
});
