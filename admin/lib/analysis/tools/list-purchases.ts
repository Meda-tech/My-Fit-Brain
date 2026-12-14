import { z } from 'zod';

import { read } from '../db';
import { dateOnly, nowLabel, type Period } from '../dates';
import { PURCHASE_STATUS_WORDS, STAGES_NOW, answer, callKindLabel, clientLabel, count, pageNote, rupees, stageLabel, table, type StaffName } from '../format';
import { LIST_DEFAULT, findStaff, limitInput, pageInput, pageOf, periodInput, periodOf } from './inputs';
import { defineTool } from './types';

// The rows of Admin → Purchases: every assessment purchase (paid, refunded, cancelled) and every open try (not paid).
// One row = one client's journey for one assessment. A row is placed on the day it was paid, else the day of its
// first try.

export interface PurchaseRow {
  client_name: string | null;
  mobile_ending: string | null;
  /** Shown as the code (IA, MA), never the full name, next to a client. */
  assessment_code: string;
  status: string;
  amount_paise: number;
  coordinator_name: string | null;
  first_tried_at: Date;
  paid_at: Date | null;
  tries: number;
  stage_now: string;
  not_interested_at: string | null;
}

export interface PurchaseTotals {
  status: string;
  n: number;
  paise: number;
  not_interested: number;
}

const STATUSES = ['paid', 'not_paid', 'refunded', 'cancelled'] as const;

function standing(r: PurchaseRow): string {
  if (r.not_interested_at) return `Not interested (at the ${callKindLabel(r.not_interested_at)})`;
  return stageLabel(r.stage_now);
}

/** Pure: the rows as an answer. */
export function renderPurchases(input: {
  period: Period;
  filters: string[];
  totals: PurchaseTotals[];
  rows: PurchaseRow[];
  page?: number;
  limit?: number;
  now: Date;
}): string {
  const { period, filters, totals, rows, now } = input;
  const page = input.page ?? 1;
  const limit = input.limit ?? LIST_DEFAULT;
  const head = `**Purchases** · ${period.label}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  const all = totals.reduce((a, t) => a + t.n, 0);
  if (all === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No purchases or tries match.');

  const parts = STATUSES.map((s) => {
    const t = totals.find((x) => x.status === s);
    if (!t || t.n === 0) return null;
    return s === 'paid' ? `${t.n} paid (${rupees(t.paise)})` : `${t.n} ${PURCHASE_STATUS_WORDS[s].toLowerCase()}`;
  }).filter(Boolean);
  const notInterested = totals.reduce((a, t) => a + t.not_interested, 0);

  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(all, 'row')}**: ${parts.join(', ')}.${notInterested > 0 ? ` Marked Not interested: ${notInterested}.` : ''}`,
    rows.length > 0
      ? table(
          ['Date', 'Client', 'Assessment', 'Status', 'Stands at', 'Tries', 'Coordinator'],
          rows.map((r) => [
            dateOnly(r.paid_at ?? r.first_tried_at),
            clientLabel(r.client_name, r.mobile_ending),
            r.assessment_code,
            PURCHASE_STATUS_WORDS[r.status] ?? r.status,
            standing(r),
            r.tries,
            r.coordinator_name ?? 'Not assigned yet',
          ]),
        )
      : null,
    pageNote(rows.length, all, page, limit),
    'Date = the day it was paid, else the day of the first try. Not paid = the person tried on the pay page and has not paid. "Stands at" is where the purchase is today. The assessment is shown as its code.',
  );
}

export const listPurchases = defineTool({
  name: 'list_purchases',
  title: 'Purchases and tries',
  description:
    'Lists assessment purchases and unpaid tries, newest first, with the client (name and last 4 digits), the assessment, paid or not, the stage it stands at today, the number of tries and the coordinator. ' +
    'Filter by period, status, stage, coordinator, assessment or "not interested". Answers "who paid this week?", "who is stuck at the booking stage?", "who was marked Not interested?", "which tries never paid?". ' +
    'The totals cover everything that matches, also when the list is cut short; ask with "page" for the next rows.',
  input: z.object({
    ...periodInput,
    status: z.enum(STATUSES).optional().describe('paid, not_paid (tried on the pay page, not paid), refunded or cancelled.'),
    stage: z
      .enum(STAGES_NOW)
      .optional()
      .describe(
        'Where the purchase stands today: payment (not paid yet), assessment_not_started, assessment_started, presentation_booking, report_presentation, package_call, package_started (with CRM), all_done, before_system (paid before the team used this system), none (refunded or cancelled).',
      ),
    coordinator: z.string().max(80).optional().describe('Only the clients of this coordinator, by name.'),
    assessment: z.string().max(20).optional().describe('Only this assessment, by its code: IA (Intimacy) or MA (Mind).'),
    not_interested: z.boolean().optional().describe('true = only purchases marked Not interested; false = leave those out.'),
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_30_days');
    const s = period.start;
    const e = period.end;
    const status = args.status ?? null;
    const stage = args.stage ?? null;
    const code = args.assessment?.trim().toUpperCase() || null;
    const gone = args.not_interested ?? null;
    const { limit, page, offset } = pageOf(args);
    const data = await read(async (sql) => {
      const coordinator: StaffName | null = await findStaff(sql, args.coordinator);
      const who = coordinator?.staff_id ?? null;
      const [totals, rows] = await Promise.all([
        sql<PurchaseTotals[]>`
          SELECT status, count(*)::int AS n, coalesce(sum(amount_paise), 0)::float8 AS paise,
                 (count(*) FILTER (WHERE not_interested_at IS NOT NULL))::int AS not_interested
          FROM analysis.purchases
          WHERE coalesce(paid_at, first_tried_at) >= ${s}::timestamptz AND coalesce(paid_at, first_tried_at) < ${e}::timestamptz
            AND (${status}::text IS NULL OR status = ${status})
            AND (${stage}::text IS NULL OR stage_now = ${stage})
            AND (${code}::text IS NULL OR upper(assessment_code) = ${code})
            AND (${who}::uuid IS NULL OR coordinator_id = ${who}::uuid)
            AND (${gone}::boolean IS NULL OR (not_interested_at IS NOT NULL) = ${gone}::boolean)
          GROUP BY status`,
        sql<PurchaseRow[]>`
          SELECT client_name, mobile_ending, assessment_code, status, amount_paise, coordinator_name,
                 first_tried_at, paid_at, tries, stage_now, not_interested_at
          FROM analysis.purchases
          WHERE coalesce(paid_at, first_tried_at) >= ${s}::timestamptz AND coalesce(paid_at, first_tried_at) < ${e}::timestamptz
            AND (${status}::text IS NULL OR status = ${status})
            AND (${stage}::text IS NULL OR stage_now = ${stage})
            AND (${code}::text IS NULL OR upper(assessment_code) = ${code})
            AND (${who}::uuid IS NULL OR coordinator_id = ${who}::uuid)
            AND (${gone}::boolean IS NULL OR (not_interested_at IS NOT NULL) = ${gone}::boolean)
          ORDER BY coalesce(paid_at, first_tried_at) DESC, purchase_id
          LIMIT ${limit} OFFSET ${offset}`,
      ]);
      return { coordinator, totals, rows };
    });
    const filters = [
      status ? PURCHASE_STATUS_WORDS[status] : null,
      stage ? `stage: ${stageLabel(stage)}` : null,
      data.coordinator ? `coordinator: ${data.coordinator.name}` : null,
      code ? `assessment: ${code}` : null,
      gone === true ? 'Not interested only' : gone === false ? 'without Not interested' : null,
    ].filter((f): f is string => f !== null);
    return renderPurchases({ period, filters, totals: data.totals, rows: data.rows, page, limit, now });
  },
});
