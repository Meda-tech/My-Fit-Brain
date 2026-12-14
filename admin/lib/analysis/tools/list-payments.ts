import { z } from 'zod';

import { read } from '../db';
import { dateTime, nowLabel, type Period } from '../dates';
import { PAYMENT_STATES, answer, clientLabel, count, methodText, pageNote, paymentStateLabel, rupees, table, type StaffName } from '../format';
import { clientFilter, clientInput, findStaff, limitInput, pageInput, pageOf, periodInput, periodOf, staffAs, staffInput } from './inputs';
import { defineTool } from './types';

// The Payments page as a list: assessment payments and package payments, each read from its own view and joined
// here, newest first (never a SQL union, as on the screen). A payment is placed on the day it was paid, else tried.

export interface PaymentLine {
  kind: 'assessment' | 'package';
  payment_time: Date;
  client_name: string | null;
  mobile_ending: string | null;
  /** The assessment's code, or the package's name. */
  paid_for: string | null;
  amount_paise: number;
  payment_state: string;
  manual: boolean;
  method: string | null;
  recorded_by_name: string | null;
  accounts_check: string | null;
  staff_name: string | null;
}

export interface PaymentTotals {
  n: number;
  received: number;
  received_paise: number;
}

export const PAYMENT_KINDS = ['all', 'assessment', 'package'] as const;
export const PAYMENT_METHODS = ['razorpay', 'manual', 'upi', 'bank_transfer', 'other'] as const;
const METHOD_WORDS: Record<(typeof PAYMENT_METHODS)[number], string> = {
  razorpay: 'Razorpay',
  manual: 'Manual (all)',
  upi: 'Manual · UPI',
  bank_transfer: 'Manual · Bank transfer',
  other: 'Manual · Other',
};

/** Pure: the two lists as one, newest first, and the page asked for. */
export function mergePayments(a: PaymentLine[], b: PaymentLine[], offset: number, limit: number): PaymentLine[] {
  return [...a, ...b].sort((x, y) => new Date(y.payment_time).getTime() - new Date(x.payment_time).getTime()).slice(offset, offset + limit);
}

/** Pure: the rows as an answer. */
export function renderPayments(input: {
  period: Period;
  filters: string[];
  assessment: PaymentTotals | null;
  pack: PaymentTotals | null;
  rows: PaymentLine[];
  page: number;
  limit: number;
  now: Date;
}): string {
  const { period, filters, assessment, pack, rows, page, limit, now } = input;
  const head = `**Payments** · ${period.label}${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  const total = (assessment?.n ?? 0) + (pack?.n ?? 0);
  if (total === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No payment or try matches.');
  const received = (assessment?.received_paise ?? 0) + (pack?.received_paise ?? 0);
  const parts = [
    assessment ? `assessment payments: ${assessment.n} rows, ${assessment.received} received (${rupees(assessment.received_paise)})` : null,
    pack ? `package payments: ${pack.n} rows, ${pack.received} received (${rupees(pack.received_paise)})` : null,
  ].filter(Boolean);
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(total, 'payment')} · ${rupees(received)} received** — ${parts.join('; ')}.`,
    rows.length > 0
      ? table(
          ['Date', 'Type', 'Client', 'For', 'Amount', 'Method', 'Status', 'Recorded by', 'Accounts check', 'Coordinator / CRM'],
          rows.map((p) => [
            dateTime(p.payment_time),
            p.kind === 'assessment' ? 'Assessment' : 'Package',
            clientLabel(p.client_name, p.mobile_ending),
            p.paid_for ?? '—',
            rupees(p.amount_paise),
            methodText(p.manual, p.method),
            paymentStateLabel(p.payment_state),
            p.manual ? (p.recorded_by_name ?? '—') : '—',
            p.accounts_check === 'pending' ? 'Pending' : p.accounts_check ? p.accounts_check : '—',
            p.staff_name ?? '—',
          ]),
        )
      : null,
    pageNote(rows.length, total, page, limit),
    'Date = when it was paid, else when it was tried. Received = paid and not refunded. Not paid = started on the pay page and never completed. Manual = recorded by staff with a proof (UPI, bank transfer, other); reference IDs and proofs are not shown here. The last column is the client\'s coordinator, or for a package payment after the handover the CRM.',
  );
}

export const listPayments = defineTool({
  name: 'list_payments',
  title: 'Payments, one by one',
  description:
    'Lists payments and payment tries like the Payments page, newest first: assessment payments, package payments, or both. Each row: date, client, what it was for, amount, method (Razorpay or manual: UPI, bank transfer, other), ' +
    'status (Paid, Not paid, Payment failed, Refund needed, Refunded, Cancelled), who recorded a manual payment, and the accounts check. The totals say how much was received. ' +
    'Answers "which payments came in today?", "show the manual payments of this month", "which payments failed?". For totals by day or method use get_payment_summary.',
  input: z.object({
    kind: z.enum(PAYMENT_KINDS).optional().describe('all (default), assessment (the assessment fee) or package (counselling package payments).'),
    ...periodInput,
    status: z.enum(PAYMENT_STATES).optional().describe('paid, not_paid (tried, never completed), failed, refund_needed, refunded or cancelled.'),
    method: z.enum(PAYMENT_METHODS).optional().describe('razorpay (online), manual (every manual payment), or one manual method: upi, bank_transfer, other.'),
    staff: staffInput.describe('Only payments of the clients of this coordinator or CRM person, by name.'),
    client: clientInput,
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_7_days');
    const s = period.start;
    const e = period.end;
    const kind = args.kind ?? 'all';
    const state = args.status ?? null;
    const manual = args.method === undefined ? null : args.method !== 'razorpay';
    const method = args.method === 'upi' || args.method === 'bank_transfer' || args.method === 'other' ? args.method : null;
    const who = clientFilter(args.client);
    const name = who.name;
    const ending = who.ending;
    const { limit, page, offset } = pageOf(args);
    const upTo = offset + limit;
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const role = staffAs(staff, ['coordinator', 'crm'], 'a coordinator or a CRM person');
      const coordinator = role === 'coordinator' ? (staff?.staff_id ?? null) : null;
      const crm = role === 'crm' ? (staff?.staff_id ?? null) : null;
      // A CRM person has no assessment payments: that list is left out for them.
      const wantAssessment = kind !== 'package' && crm === null;
      const wantPackage = kind !== 'assessment';
      const [aTotals, aRows, pTotals, pRows] = await Promise.all([
        wantAssessment
          ? sql<PaymentTotals[]>`
              SELECT count(*)::int AS n, (count(*) FILTER (WHERE received))::int AS received,
                     coalesce(sum(amount_paise) FILTER (WHERE received), 0)::float8 AS received_paise
              FROM analysis.assessment_payments
              WHERE payment_time >= ${s}::timestamptz AND payment_time < ${e}::timestamptz
                AND (${state}::text IS NULL OR payment_state = ${state})
                AND (${manual}::boolean IS NULL OR manual = ${manual}::boolean)
                AND (${method}::text IS NULL OR method = ${method})
                AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
                AND (${name}::text IS NULL OR client_name ILIKE ${name})
                AND (${ending}::text IS NULL OR mobile_ending = ${ending})`
          : null,
        wantAssessment
          ? sql<PaymentLine[]>`
              SELECT 'assessment' AS kind, payment_time, client_name, mobile_ending, assessment_code AS paid_for, amount_paise,
                     payment_state, manual, method, recorded_by_name, accounts_check, coordinator_name AS staff_name
              FROM analysis.assessment_payments
              WHERE payment_time >= ${s}::timestamptz AND payment_time < ${e}::timestamptz
                AND (${state}::text IS NULL OR payment_state = ${state})
                AND (${manual}::boolean IS NULL OR manual = ${manual}::boolean)
                AND (${method}::text IS NULL OR method = ${method})
                AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
                AND (${name}::text IS NULL OR client_name ILIKE ${name})
                AND (${ending}::text IS NULL OR mobile_ending = ${ending})
              ORDER BY payment_time DESC, payment_id
              LIMIT ${upTo}`
          : [],
        wantPackage
          ? sql<PaymentTotals[]>`
              SELECT count(*)::int AS n, (count(*) FILTER (WHERE received))::int AS received,
                     coalesce(sum(amount_paise) FILTER (WHERE received), 0)::float8 AS received_paise
              FROM analysis.package_payments
              WHERE payment_time >= ${s}::timestamptz AND payment_time < ${e}::timestamptz
                AND (${state}::text IS NULL OR payment_state = ${state})
                AND (${manual}::boolean IS NULL OR manual = ${manual}::boolean)
                AND (${method}::text IS NULL OR method = ${method})
                AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
                AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
                AND (${name}::text IS NULL OR client_name ILIKE ${name})
                AND (${ending}::text IS NULL OR mobile_ending = ${ending})`
          : null,
        wantPackage
          ? sql<PaymentLine[]>`
              SELECT 'package' AS kind, payment_time, client_name, mobile_ending, package_name AS paid_for, amount_paise,
                     payment_state, manual, method, recorded_by_name, accounts_check,
                     CASE WHEN after_handover THEN coalesce(crm_name, coordinator_name) ELSE coordinator_name END AS staff_name
              FROM analysis.package_payments
              WHERE payment_time >= ${s}::timestamptz AND payment_time < ${e}::timestamptz
                AND (${state}::text IS NULL OR payment_state = ${state})
                AND (${manual}::boolean IS NULL OR manual = ${manual}::boolean)
                AND (${method}::text IS NULL OR method = ${method})
                AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
                AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
                AND (${name}::text IS NULL OR client_name ILIKE ${name})
                AND (${ending}::text IS NULL OR mobile_ending = ${ending})
              ORDER BY payment_time DESC, payment_id
              LIMIT ${upTo}`
          : [],
      ]);
      return { staff, assessment: aTotals ? (aTotals[0] ?? null) : null, pack: pTotals ? (pTotals[0] ?? null) : null, aRows, pRows };
    });
    const filters = [
      kind === 'assessment' ? 'assessment payments' : kind === 'package' ? 'package payments' : null,
      state ? paymentStateLabel(state) : null,
      args.method ? METHOD_WORDS[args.method] : null,
      data.staff ? data.staff.name : null,
      who.text,
    ].filter((f): f is string => f !== null);
    return renderPayments({ period, filters, assessment: data.assessment, pack: data.pack, rows: mergePayments([...data.aRows], [...data.pRows], offset, limit), page, limit, now });
  },
});
