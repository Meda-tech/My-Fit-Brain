import { z } from 'zod';

import { read } from '../db';
import { bucketLabel, bucketOf, bucketsIn, nowLabel, type Every, type Period } from '../dates';
import { answer, count, methodText, pct, rupees, table } from '../format';
import { everyInput, periodInput, periodOf } from './inputs';
import { AskAgain, defineTool } from './types';

// Money for a period: what was received (by kind, method, assessment, who looks after the client), and what did not
// come in (tries not paid or failed, refunds needed, refunded). Both kinds of payment are read on their own and
// added up here.

export interface MoneyRow {
  kind: 'assessment' | 'package';
  payment_time: Date;
  payment_state: string;
  received: boolean;
  manual: boolean;
  method: string | null;
  amount_paise: number;
  /** The assessment's code, or "Package". */
  paid_for: string | null;
  staff_name: string | null;
}

export interface TriedCounts {
  tried: number;
  paid: number;
}

interface Sum {
  n: number;
  paise: number;
}
function sumBy(rows: MoneyRow[], key: (r: MoneyRow) => string): [string, Sum][] {
  const map = new Map<string, Sum>();
  for (const r of rows) {
    const held = map.get(key(r)) ?? { n: 0, paise: 0 };
    map.set(key(r), { n: held.n + 1, paise: held.paise + r.amount_paise });
  }
  return [...map.entries()].sort((a, b) => b[1].paise - a[1].paise || a[0].localeCompare(b[0]));
}
function total(rows: MoneyRow[]): Sum {
  return { n: rows.length, paise: rows.reduce((a, r) => a + r.amount_paise, 0) };
}
const cells = (s: Sum) => [s.n, rupees(s.paise)];

/** Pure: the payments as sums. */
export function renderPaymentSummary(input: { period: Period; every: Every | null; rows: MoneyRow[]; tried: TriedCounts; cut: boolean; now: Date }): string {
  const { period, every, rows, tried, cut, now } = input;
  const head = `**Money** · ${period.label}`;
  if (rows.length === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No payment or try in this period.');

  const got = rows.filter((r) => r.received);
  const all = total(got);
  const of = (kind: MoneyRow['kind']) => total(got.filter((r) => r.kind === kind));
  const state = (s: string) => total(rows.filter((r) => r.payment_state === s));
  const notPaid = state('not_paid');
  const failed = state('failed');
  const refundNeeded = state('refund_needed');
  const refunded = state('refunded');
  const cancelled = state('cancelled');

  let overTime: string | null = null;
  if (every) {
    const keys = bucketsIn(period, every);
    const sums = new Map<string, { a: number; p: number; n: number }>();
    for (const r of got) {
      const key = bucketOf(r.payment_time, every);
      const held = sums.get(key) ?? { a: 0, p: 0, n: 0 };
      sums.set(key, { a: held.a + (r.kind === 'assessment' ? r.amount_paise : 0), p: held.p + (r.kind === 'package' ? r.amount_paise : 0), n: held.n + 1 });
    }
    overTime = table(
      [every === 'day' ? 'Day' : every === 'week' ? 'Week' : 'Month', 'Payments received', 'Assessments', 'Packages', 'Total'],
      keys.map((k) => {
        const v = sums.get(k) ?? { a: 0, p: 0, n: 0 };
        return [bucketLabel(k, every), v.n, rupees(v.a), rupees(v.p), rupees(v.a + v.p)];
      }),
    );
  }

  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**Received: ${rupees(all.paise)}** in ${count(all.n, 'payment')} (paid and not refunded).`,
    table(
      ['Received', 'Payments', 'Amount'],
      [
        ['Assessment payments', ...cells(of('assessment'))],
        ['Package payments', ...cells(of('package'))],
        ['Through Razorpay', ...cells(total(got.filter((r) => !r.manual)))],
        ['Manual payments (recorded by staff)', ...cells(total(got.filter((r) => r.manual)))],
      ],
    ),
    table(['By method', 'Payments', 'Amount'], sumBy(got, (r) => methodText(r.manual, r.method)).map(([k, v]) => [k, ...cells(v)])),
    table(['Paid for', 'Payments', 'Amount'], sumBy(got, (r) => (r.kind === 'package' ? 'Package' : (r.paid_for ?? 'Assessment'))).map(([k, v]) => [k, ...cells(v)])),
    table(['Client looked after by', 'Payments', 'Amount'], sumBy(got, (r) => r.staff_name ?? 'Not assigned yet').map(([k, v]) => [k, ...cells(v)])),
    overTime ? `**Received per ${every}**` : null,
    overTime,
    table(
      ['Did not come in, or went back', 'Payments', 'Amount'],
      [
        ['Not paid (started, never completed)', ...cells(notPaid)],
        ['Payment failed', ...cells(failed)],
        ['Refund needed (still counted as received)', ...cells(refundNeeded)],
        ['Refunded', ...cells(refunded)],
        ['Cancelled (manual payments)', ...cells(cancelled)],
      ],
    ),
    `Of the ${count(tried.tried, 'journey')} that first tried to pay for an assessment in this period, ${tried.paid} paid (${pct(tried.paid, tried.tried)}).`,
    cut ? 'There are more payments in this period than one answer can add up; ask for a shorter period.' : null,
    'A payment is counted on the day it was paid, else the day it was tried. "Client looked after by" = the client\'s coordinator, or the CRM for a package payment made after the handover; it is who has the client today, not who took the money.',
  );
}

const MONEY_MAX = 40_000;
const BUCKETS_MAX = 120;

export const getPaymentSummary = defineTool({
  name: 'get_payment_summary',
  title: 'Money received and not received',
  description:
    'Money for a period: the amount received in total and split by kind (assessment, package), Razorpay or manual, method (UPI, bank transfer, other), assessment, and whose clients paid; optionally per day, week or month. ' +
    'Also what did not come in: tries not paid, failed payments, refunds needed, refunded and cancelled, and the share of tries that ended in a payment. ' +
    'Answers "how much money came in this month?", "how much was manual?", "how many payments failed?". For the payments one by one use list_payments.',
  input: z.object({
    ...periodInput,
    every: everyInput.describe('Also show the money received per day, week (Monday to Sunday) or month. Left out = totals only.'),
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'this_month');
    const every = args.every ?? null;
    if (every && bucketsIn(period, every).length > BUCKETS_MAX) {
      throw new AskAgain(`That would be more than ${BUCKETS_MAX} rows. Ask per week or per month ("every"), or for a shorter period.`);
    }
    const s = period.start;
    const e = period.end;
    const max = MONEY_MAX;
    const data = await read(async (sql) => {
      const [a, p, tried] = await Promise.all([
        sql<MoneyRow[]>`
          SELECT 'assessment' AS kind, payment_time, payment_state, received, manual, method, amount_paise,
                 assessment_code AS paid_for, coordinator_name AS staff_name
          FROM analysis.assessment_payments
          WHERE payment_time >= ${s}::timestamptz AND payment_time < ${e}::timestamptz
          LIMIT ${max}`,
        sql<MoneyRow[]>`
          SELECT 'package' AS kind, payment_time, payment_state, received, manual, method, amount_paise,
                 package_name AS paid_for,
                 CASE WHEN after_handover THEN coalesce(crm_name, coordinator_name) ELSE coordinator_name END AS staff_name
          FROM analysis.package_payments
          WHERE payment_time >= ${s}::timestamptz AND payment_time < ${e}::timestamptz
          LIMIT ${max}`,
        sql<TriedCounts[]>`
          SELECT count(*)::int AS tried, (count(*) FILTER (WHERE paid_at IS NOT NULL))::int AS paid
          FROM analysis.purchases
          WHERE first_tried_at >= ${s}::timestamptz AND first_tried_at < ${e}::timestamptz`,
      ]);
      return { rows: [...a, ...p], tried: tried[0] ?? { tried: 0, paid: 0 }, cut: a.length >= MONEY_MAX || p.length >= MONEY_MAX };
    });
    return renderPaymentSummary({ period, every, rows: data.rows, tried: data.tried, cut: data.cut, now });
  },
});
