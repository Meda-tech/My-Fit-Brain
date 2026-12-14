import { z } from 'zod';

import { read } from '../db';
import { dateOnly, dateTime, nowLabel } from '../dates';
import { answer, clientLabel, methodText, rupees, table, type StaffName } from '../format';
import { LIST_DEFAULT, findStaff, limitInput, staffAs, staffInput } from './inputs';
import { defineTool } from './types';

// Money still to come or to sort out, as of now: started packages with a balance, part payments below the start
// amount, refunds needed, and manual payments the accounts team has not checked yet.

export interface BalanceRow {
  client_name: string | null;
  mobile_ending: string | null;
  crm_name: string | null;
  started_at: Date;
  payment_plan: string;
  total_paise: number;
  paid_paise: number;
  remaining_paise: number;
  sessions_done: number;
  sessions_total: number | null;
  next_session_no: number | null;
  needed_paise: number | null;
  instalment_session: number | null;
  instalment_paise: number | null;
}

export interface PartRow {
  client_name: string | null;
  mobile_ending: string | null;
  coordinator_name: string | null;
  package_first_paid_at: Date | null;
  package_paid_paise: number;
  package_total_paise: number | null;
}

export interface MoneyLine {
  kind: 'assessment' | 'package';
  payment_time: Date;
  client_name: string | null;
  mobile_ending: string | null;
  amount_paise: number;
  manual: boolean;
  method: string | null;
  recorded_by_name: string | null;
  staff_name: string | null;
}

export interface PendingTotals {
  balances: number;
  balance_paise: number;
  parts: number;
  refunds: number;
  refund_paise: number;
  checks: number;
  check_paise: number;
}

export const PENDING_PARTS = ['all', 'package_balances', 'part_payments', 'refunds_needed', 'accounts_check'] as const;
export type PendingPart = (typeof PENDING_PARTS)[number];

function instalment(b: BalanceRow): string {
  if (b.instalment_paise === null) return 'Fully paid by plan';
  return b.instalment_session ? `${rupees(b.instalment_paise)} in total before Session ${b.instalment_session}` : `${rupees(b.instalment_paise)} in total`;
}

function cutNote(shown: number, all: number): string | null {
  return all > shown ? `Showing the first ${shown} of ${all}; ask with a higher "limit" or for one staff member to see the rest.` : null;
}

/** Pure: the four lists as an answer. */
export function renderPendingMoney(input: {
  show: PendingPart;
  staff: StaffName | null;
  startPaise: number | null;
  totals: PendingTotals;
  balances: BalanceRow[];
  parts: PartRow[];
  refunds: MoneyLine[];
  checks: MoneyLine[];
  now: Date;
}): string {
  const { show, staff, startPaise, totals: t, balances, parts, refunds, checks, now } = input;
  const want = (p: PendingPart) => show === 'all' || show === p;
  const moneyTable = (rows: MoneyLine[]) =>
    table(
      ['Paid on', 'Type', 'Client', 'Amount', 'Method', 'Recorded by', 'Coordinator / CRM'],
      rows.map((r) => [dateTime(r.payment_time), r.kind === 'assessment' ? 'Assessment' : 'Package', clientLabel(r.client_name, r.mobile_ending), rupees(r.amount_paise), methodText(r.manual, r.method), r.manual ? (r.recorded_by_name ?? '—') : '—', r.staff_name ?? '—']),
    );
  return answer(
    `**Money still to come or to sort out**${staff ? ` · ${staff.name}` : ''}`,
    `As of ${nowLabel(now)}.`,
    want('package_balances') ? `**Started packages with a balance: ${t.balances} · ${rupees(t.balance_paise)} still to come**` : null,
    want('package_balances') && balances.length > 0
      ? table(
          ['Client', 'CRM', 'Started', 'Paid of total', 'Remaining', 'Sessions done', 'Needed before the next session', 'Next instalment of the plan'],
          balances.map((b) => [
            clientLabel(b.client_name, b.mobile_ending),
            b.crm_name ?? 'Not assigned yet',
            dateOnly(b.started_at),
            `${rupees(b.paid_paise)} of ${rupees(b.total_paise)}${b.payment_plan === 'custom' ? ' (custom plan)' : ''}`,
            rupees(b.remaining_paise),
            `${b.sessions_done} of ${b.sessions_total ?? '—'}`,
            b.needed_paise && b.next_session_no ? `${rupees(b.needed_paise)} for Session ${b.next_session_no}` : 'Nothing now',
            instalment(b),
          ]),
        )
      : null,
    want('package_balances') ? cutNote(balances.length, t.balances) : null,
    want('part_payments') ? `**Part payments below the start amount (package not started yet): ${t.parts}**` : null,
    want('part_payments') && parts.length > 0
      ? table(
          ['Client', 'Coordinator', 'First part paid', 'Paid so far', 'Package amount'],
          parts.map((p) => [clientLabel(p.client_name, p.mobile_ending), p.coordinator_name ?? 'Not assigned yet', dateOnly(p.package_first_paid_at), rupees(p.package_paid_paise), p.package_total_paise ? rupees(p.package_total_paise) : '—']),
        )
      : null,
    want('part_payments') && parts.length > 0 && startPaise ? `A package starts (and moves to CRM) once ${rupees(startPaise)} is paid in total on the standard plan; a custom plan has its own first amount.` : null,
    want('part_payments') ? cutNote(parts.length, t.parts) : null,
    want('refunds_needed') ? `**Refunds needed: ${t.refunds} · ${rupees(t.refund_paise)}**` : null,
    want('refunds_needed') && refunds.length > 0 ? moneyTable(refunds) : null,
    want('refunds_needed') ? cutNote(refunds.length, t.refunds) : null,
    want('accounts_check') ? `**Manual payments waiting for the accounts check: ${t.checks} · ${rupees(t.check_paise)}**` : null,
    want('accounts_check') && checks.length > 0 ? moneyTable(checks) : null,
    want('accounts_check') ? cutNote(checks.length, t.checks) : null,
    'Refund needed = money that must go back (an under-18 stop, or a second payment that arrived by mistake); a Razorpay refund is made in the Razorpay dashboard and then marked here. "Needed before the next session" is what must be paid before the CRM can book it.',
  );
}

export const listPendingMoney = defineTool({
  name: 'list_pending_money',
  title: 'Money still to come or to sort out',
  description:
    'What is pending right now: started packages that still have a balance (paid, remaining, what is needed before the next session, the next instalment of the plan), clients who paid a part of a package but not enough to start it, ' +
    'payments marked Refund needed, and manual payments the accounts team has not checked yet. With totals for each. ' +
    'Answers "how much package money is still to come?", "who has to pay before their next session?", "which refunds are pending?", "what must accounts still check?".',
  input: z.object({
    show: z.enum(PENDING_PARTS).optional().describe('all (default), or only one part: package_balances, part_payments, refunds_needed, accounts_check.'),
    staff: staffInput.describe('Only the clients of this coordinator or CRM person, by name.'),
    limit: limitInput,
  }),
  async run(args, { now }) {
    const limit = args.limit ?? LIST_DEFAULT;
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const role = staffAs(staff, ['coordinator', 'crm'], 'a coordinator or a CRM person');
      const coordinator = role === 'coordinator' ? (staff?.staff_id ?? null) : null;
      const crm = role === 'crm' ? (staff?.staff_id ?? null) : null;
      const [settings, balanceTotals, balances, partTotals, parts, aRefunds, pRefunds, aChecks, pChecks] = await Promise.all([
        sql<{ start_paise: number | null }[]>`SELECT package_start_paise::float8 AS start_paise FROM analysis.settings LIMIT 1`,
        sql<{ n: number; paise: number }[]>`
          SELECT count(*)::int AS n, coalesce(sum(remaining_paise), 0)::float8 AS paise
          FROM analysis.packages
          WHERE NOT fully_paid
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)`,
        sql<BalanceRow[]>`
          SELECT client_name, mobile_ending, crm_name, started_at, payment_plan, total_paise::float8 AS total_paise,
                 paid_paise::float8 AS paid_paise, remaining_paise::float8 AS remaining_paise, sessions_done, sessions_total,
                 next_session_no, needed_paise::float8 AS needed_paise, instalment_session, instalment_paise::float8 AS instalment_paise
          FROM analysis.packages
          WHERE NOT fully_paid
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
          ORDER BY remaining_paise DESC, package_id
          LIMIT ${limit}`,
        sql<{ n: number }[]>`
          SELECT count(*)::int AS n
          FROM analysis.purchases
          WHERE package_paid_paise > 0 AND package_id IS NULL AND status = 'paid'
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND ${crm}::uuid IS NULL`,
        sql<PartRow[]>`
          SELECT client_name, mobile_ending, coordinator_name, package_first_paid_at,
                 package_paid_paise::float8 AS package_paid_paise, package_total_paise::float8 AS package_total_paise
          FROM analysis.purchases
          WHERE package_paid_paise > 0 AND package_id IS NULL AND status = 'paid'
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND ${crm}::uuid IS NULL
          ORDER BY package_first_paid_at, purchase_id
          LIMIT ${limit}`,
        sql<MoneyLine[]>`
          SELECT 'assessment' AS kind, payment_time, client_name, mobile_ending, amount_paise, manual, method, recorded_by_name,
                 coordinator_name AS staff_name
          FROM analysis.assessment_payments
          WHERE payment_state = 'refund_needed'
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND ${crm}::uuid IS NULL
          ORDER BY payment_time, payment_id
          LIMIT 500`,
        sql<MoneyLine[]>`
          SELECT 'package' AS kind, payment_time, client_name, mobile_ending, amount_paise, manual, method, recorded_by_name,
                 CASE WHEN after_handover THEN coalesce(crm_name, coordinator_name) ELSE coordinator_name END AS staff_name
          FROM analysis.package_payments
          WHERE payment_state = 'refund_needed'
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
          ORDER BY payment_time, payment_id
          LIMIT 500`,
        sql<MoneyLine[]>`
          SELECT 'assessment' AS kind, payment_time, client_name, mobile_ending, amount_paise, manual, method, recorded_by_name,
                 coordinator_name AS staff_name
          FROM analysis.assessment_payments
          WHERE accounts_check = 'pending' AND received
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND ${crm}::uuid IS NULL
          ORDER BY payment_time, payment_id
          LIMIT 500`,
        sql<MoneyLine[]>`
          SELECT 'package' AS kind, payment_time, client_name, mobile_ending, amount_paise, manual, method, recorded_by_name,
                 CASE WHEN after_handover THEN coalesce(crm_name, coordinator_name) ELSE coordinator_name END AS staff_name
          FROM analysis.package_payments
          WHERE accounts_check = 'pending' AND received
            AND (${coordinator}::uuid IS NULL OR coordinator_id = ${coordinator}::uuid)
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
          ORDER BY payment_time, payment_id
          LIMIT 500`,
      ]);
      const byTime = (a: MoneyLine, b: MoneyLine) => new Date(a.payment_time).getTime() - new Date(b.payment_time).getTime();
      const refunds = [...aRefunds, ...pRefunds].sort(byTime);
      const checks = [...aChecks, ...pChecks].sort(byTime);
      const sum = (rows: MoneyLine[]) => rows.reduce((a, r) => a + r.amount_paise, 0);
      const totals: PendingTotals = {
        balances: balanceTotals[0]?.n ?? 0,
        balance_paise: balanceTotals[0]?.paise ?? 0,
        parts: partTotals[0]?.n ?? 0,
        refunds: refunds.length,
        refund_paise: sum(refunds),
        checks: checks.length,
        check_paise: sum(checks),
      };
      return { staff, startPaise: settings[0]?.start_paise ?? null, totals, balances, parts, refunds: refunds.slice(0, limit), checks: checks.slice(0, limit) };
    });
    return renderPendingMoney({ show: args.show ?? 'all', staff: data.staff, startPaise: data.startPaise, totals: data.totals, balances: data.balances, parts: data.parts, refunds: data.refunds, checks: data.checks, now });
  },
});
