import { z } from 'zod';

import { read } from '../db';
import { nowLabel, type Period } from '../dates';
import { TEAMS, answer, roleLabel, rupees, share, table, type StaffName, type Team } from '../format';
import { allStaff, findStaff, periodInput, periodOf, staffAs, staffInput } from './inputs';
import { defineTool } from './types';

// One row per coordinator, CRM person and counsellor for a period: what their clients did, the money that came in
// from them, their calls, and what is open on their desk right now.

interface Of {
  staff_id: string;
}
export interface CountOf extends Of {
  n: number;
}
export interface JourneyOf extends Of {
  tried: number;
  paid: number;
  completed: number;
  booked: number;
  presented: number;
  packages: number;
  not_interested: number;
}
export interface MoneyOf extends Of {
  n: number;
  paise: number;
  manual: number;
}
export interface CallsOf extends Of {
  on_time: number;
  late: number;
  never: number;
  overdue: number;
}
export interface MadeOf extends Of {
  made: number;
}
export interface TasksOf extends Of {
  open: number;
  late: number;
}
export interface PackagesOf extends Of {
  packages: number;
  started: number;
  with_balance: number;
  remaining_paise: number;
  need_money: number;
  need_booking: number;
  finished: number;
}
export interface SessionsOf extends Of {
  booked: number;
  done: number;
}
export interface SlotsOf extends Of {
  slots: number;
  done: number;
  not_marked: number;
  cancelled: number;
  reschedules: number;
}
export interface BecameOf extends Of {
  presented: number;
  became_package: number;
}

export interface ScorecardData {
  clients: CountOf[];
  crmClients: CountOf[];
  counsellorClients: CountOf[];
  journeys: JourneyOf[];
  assessmentMoney: MoneyOf[];
  packageMoneyBefore: MoneyOf[];
  packageMoneyAfter: MoneyOf[];
  calls: CallsOf[];
  made: MadeOf[];
  tasks: TasksOf[];
  packages: PackagesOf[];
  crmSessions: SessionsOf[];
  presentations: SlotsOf[];
  sessions: SlotsOf[];
  became: BecameOf[];
}

function pick<T extends Of>(rows: T[], id: string): T | undefined {
  return rows.find((r) => r.staff_id === id);
}

function callCells(d: ScorecardData, id: string): (string | number)[] {
  const c = pick(d.calls, id);
  const needed = c ? c.on_time + c.late + c.never + c.overdue : 0;
  const t = pick(d.tasks, id);
  return [pick(d.made, id)?.made ?? 0, needed > 0 ? share(c?.on_time ?? 0, needed) : '—', t ? `${t.open} (${t.late} late)` : '0'];
}

/** Pure: the numbers as one table per team. */
export function renderScorecard(input: { period: Period; staff: StaffName[]; teams: readonly Team[]; data: ScorecardData; now: Date }): string {
  const { period, staff, teams, data: d, now } = input;
  const of = (role: string) => staff.filter((s) => s.role === role).sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name));
  const label = (s: StaffName) => (s.is_active ? s.name : `${s.name} (inactive)`);
  const parts: (string | null)[] = [];

  const coordinators = teams.includes('coordinator') ? of('coordinator') : [];
  if (coordinators.length > 0) {
    parts.push(
      '**Coordinators**',
      table(
        ['Coordinator', 'Clients today', 'New tries', 'Paid', 'Assessments completed', 'Presentations booked', 'Presentations done', 'Packages started', 'Not interested', 'Money from their clients', 'Manual payments', 'Calls made', 'Called on time', 'Open tasks now'],
        coordinators.map((s) => {
          const j = pick(d.journeys, s.staff_id);
          const a = pick(d.assessmentMoney, s.staff_id);
          const p = pick(d.packageMoneyBefore, s.staff_id);
          return [
            label(s),
            pick(d.clients, s.staff_id)?.n ?? 0,
            j?.tried ?? 0,
            j?.paid ?? 0,
            j?.completed ?? 0,
            j?.booked ?? 0,
            j?.presented ?? 0,
            j?.packages ?? 0,
            j?.not_interested ?? 0,
            rupees((a?.paise ?? 0) + (p?.paise ?? 0)),
            (a?.manual ?? 0) + (p?.manual ?? 0),
            ...callCells(d, s.staff_id),
          ];
        }),
      ),
    );
  }

  const crms = teams.includes('crm') ? of('crm') : [];
  if (crms.length > 0) {
    parts.push(
      '**CRM**',
      table(
        ['CRM', 'Clients today', 'Packages', 'Started in the period', 'Sessions booked', 'Sessions done', 'Money collected', 'Still to come', 'Waiting for money', 'Waiting for a booking', 'All sessions done', 'Calls made', 'Called on time', 'Open tasks now'],
        crms.map((s) => {
          const k = pick(d.packages, s.staff_id);
          const x = pick(d.crmSessions, s.staff_id);
          return [
            label(s),
            pick(d.crmClients, s.staff_id)?.n ?? 0,
            k?.packages ?? 0,
            k?.started ?? 0,
            x?.booked ?? 0,
            x?.done ?? 0,
            rupees(pick(d.packageMoneyAfter, s.staff_id)?.paise ?? 0),
            k ? `${rupees(k.remaining_paise)} on ${k.with_balance}` : rupees(0),
            k?.need_money ?? 0,
            k?.need_booking ?? 0,
            k?.finished ?? 0,
            ...callCells(d, s.staff_id),
          ];
        }),
      ),
    );
  }

  const counsellors = teams.includes('counsellor') ? of('counsellor') : [];
  if (counsellors.length > 0) {
    parts.push(
      '**Counsellors**',
      table(
        ['Counsellor', 'Clients today', 'Presentations', 'Presentations done', 'Presentations not marked done now', 'Presentations cancelled', 'Presentation reschedules', 'Became packages', 'Sessions', 'Sessions done', 'Sessions not marked done now', 'Session reschedules'],
        counsellors.map((s) => {
          const p = pick(d.presentations, s.staff_id);
          const x = pick(d.sessions, s.staff_id);
          const b = pick(d.became, s.staff_id);
          return [
            label(s),
            pick(d.counsellorClients, s.staff_id)?.n ?? 0,
            p?.slots ?? 0,
            p?.done ?? 0,
            p?.not_marked ?? 0,
            p?.cancelled ?? 0,
            p?.reschedules ?? 0,
            b && b.presented > 0 ? share(b.became_package, b.presented) : '—',
            x?.slots ?? 0,
            x?.done ?? 0,
            x?.not_marked ?? 0,
            x?.reschedules ?? 0,
          ];
        }),
      ),
    );
  }

  if (parts.length === 0) return answer(`**Team scorecard** · ${period.label}`, `As of ${nowLabel(now)}.`, 'No coordinator, CRM person or counsellor matches.');
  return answer(
    `**Team scorecard** · ${period.label}`,
    `As of ${nowLabel(now)}.`,
    ...parts,
    [
      'How to read this:',
      '- Everything is counted under who has the client TODAY (after "Move clients", older work shows under the new person). "Calls made" is exact: it counts under the person who made each call.',
      '- "Clients today", "Open tasks now", "Not marked done now", and the CRM\'s package columns are as of this moment; the other columns count what happened in the period.',
      coordinators.length > 0 ? '- Coordinators: money = assessment payments of their clients plus package payments collected before the handover to CRM. Called on time = first call by the due time, out of the calls that needed one in the period.' : null,
      crms.length > 0 ? '- CRM: "Waiting for money" = the next session is locked until an instalment is paid; "Waiting for a booking" = the next session can be booked and is not. Called on time = first call by the due time, out of the calls that needed one in the period.' : null,
      counsellors.length > 0 ? '- Counsellors: presentations and sessions are placed on their slot date. "Became packages" = of the presentations marked done in the period, how many clients have started a package since.' : null,
    ]
      .filter(Boolean)
      .join('\n'),
  );
}

export const getTeamScorecard = defineTool({
  name: 'get_team_scorecard',
  title: 'Team scorecard',
  description:
    'One row per coordinator, CRM person and counsellor for a period. Coordinators: clients, new tries, paid, assessments completed, presentations booked and done, packages started, Not interested, money from their clients, calls made, on-time share, open tasks. ' +
    'CRM: packages, sessions booked and done, money collected, money still to come, packages waiting for money or a booking. Counsellors: presentations and sessions (done, not marked done, cancelled, rescheduled) and how many presentations became packages. ' +
    'Answers "how is each person doing this month?", "compare the coordinators", "who converts presentations into packages?". Name one staff member to see only their row.',
  input: z.object({
    ...periodInput,
    staff: staffInput,
    team: z.enum(TEAMS).optional().describe('Only one team: coordinator, crm or counsellor.'),
    include_inactive: z.boolean().optional().describe('Also show staff who were made inactive (default: active staff only).'),
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_30_days');
    const s = period.start;
    const e = period.end;
    const d1 = period.from;
    const d2 = period.to;
    const result = await read(async (sql) => {
      const [named, everyone] = await Promise.all([findStaff(sql, args.staff), allStaff(sql)]);
      const role = staffAs(named, TEAMS, 'a coordinator, a CRM person or a counsellor');
      const [clients, crmClients, counsellorClients, journeys, assessmentMoney, packageMoneyBefore, packageMoneyAfter, calls, made, tasks, packages, crmSessions, presentations, sessions, became] = await Promise.all([
        sql<CountOf[]>`SELECT coordinator_id AS staff_id, count(*)::int AS n FROM analysis.clients WHERE coordinator_id IS NOT NULL GROUP BY coordinator_id`,
        sql<CountOf[]>`SELECT crm_id AS staff_id, count(*)::int AS n FROM analysis.clients WHERE crm_id IS NOT NULL GROUP BY crm_id`,
        sql<CountOf[]>`SELECT counsellor_id AS staff_id, count(*)::int AS n FROM analysis.client_counsellors GROUP BY counsellor_id`,
        sql<JourneyOf[]>`
          SELECT coordinator_id AS staff_id,
                 (count(*) FILTER (WHERE first_tried_at >= ${s}::timestamptz AND first_tried_at < ${e}::timestamptz))::int AS tried,
                 (count(*) FILTER (WHERE paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz))::int AS paid,
                 (count(*) FILTER (WHERE assessment_completed_at >= ${s}::timestamptz AND assessment_completed_at < ${e}::timestamptz))::int AS completed,
                 (count(*) FILTER (WHERE presentation_booked_at >= ${s}::timestamptz AND presentation_booked_at < ${e}::timestamptz))::int AS booked,
                 (count(*) FILTER (WHERE presentation_done_at >= ${s}::timestamptz AND presentation_done_at < ${e}::timestamptz))::int AS presented,
                 (count(*) FILTER (WHERE package_started_at >= ${s}::timestamptz AND package_started_at < ${e}::timestamptz))::int AS packages,
                 (count(*) FILTER (WHERE not_interested_on >= ${s}::timestamptz AND not_interested_on < ${e}::timestamptz))::int AS not_interested
          FROM analysis.purchases WHERE coordinator_id IS NOT NULL GROUP BY coordinator_id`,
        sql<MoneyOf[]>`
          SELECT coordinator_id AS staff_id, count(*)::int AS n, coalesce(sum(amount_paise), 0)::float8 AS paise,
                 (count(*) FILTER (WHERE manual))::int AS manual
          FROM analysis.assessment_payments
          WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz AND coordinator_id IS NOT NULL
          GROUP BY coordinator_id`,
        sql<MoneyOf[]>`
          SELECT coordinator_id AS staff_id, count(*)::int AS n, coalesce(sum(amount_paise), 0)::float8 AS paise,
                 (count(*) FILTER (WHERE manual))::int AS manual
          FROM analysis.package_payments
          WHERE received AND after_handover IS NOT TRUE AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz AND coordinator_id IS NOT NULL
          GROUP BY coordinator_id`,
        sql<MoneyOf[]>`
          SELECT crm_id AS staff_id, count(*)::int AS n, coalesce(sum(amount_paise), 0)::float8 AS paise,
                 (count(*) FILTER (WHERE manual))::int AS manual
          FROM analysis.package_payments
          WHERE received AND after_handover AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz AND crm_id IS NOT NULL
          GROUP BY crm_id`,
        sql<CallsOf[]>`
          SELECT owner_id AS staff_id,
                 (count(*) FILTER (WHERE response = 'called_on_time'))::int AS on_time,
                 (count(*) FILTER (WHERE response = 'called_late'))::int AS late,
                 (count(*) FILTER (WHERE response = 'closed_after_due'))::int AS never,
                 (count(*) FILTER (WHERE response = 'open_overdue'))::int AS overdue
          FROM analysis.calls
          WHERE owner_id IS NOT NULL AND first_due_at >= ${s}::timestamptz AND first_due_at < ${e}::timestamptz
          GROUP BY owner_id`,
        sql<MadeOf[]>`
          SELECT made_by_id AS staff_id, count(*)::int AS made
          FROM analysis.call_attempts
          WHERE made_by_id IS NOT NULL AND at >= ${s}::timestamptz AND at < ${e}::timestamptz
          GROUP BY made_by_id`,
        sql<TasksOf[]>`
          SELECT owner_id AS staff_id, count(*)::int AS open, (count(*) FILTER (WHERE late_now))::int AS late
          FROM analysis.open_tasks WHERE owner_id IS NOT NULL GROUP BY owner_id`,
        sql<PackagesOf[]>`
          SELECT crm_id AS staff_id, count(*)::int AS packages,
                 (count(*) FILTER (WHERE started_at >= ${s}::timestamptz AND started_at < ${e}::timestamptz))::int AS started,
                 (count(*) FILTER (WHERE NOT fully_paid))::int AS with_balance,
                 coalesce(sum(remaining_paise), 0)::float8 AS remaining_paise,
                 (count(*) FILTER (WHERE booked_session_no IS NULL AND needed_paise > 0))::int AS need_money,
                 (count(*) FILTER (WHERE booked_session_no IS NULL AND next_session_no IS NOT NULL AND needed_paise IS NULL))::int AS need_booking,
                 (count(*) FILTER (WHERE sessions_done >= sessions_total))::int AS finished
          FROM analysis.packages WHERE crm_id IS NOT NULL GROUP BY crm_id`,
        sql<SessionsOf[]>`
          SELECT crm_id AS staff_id,
                 (count(*) FILTER (WHERE booked_at >= ${s}::timestamptz AND booked_at < ${e}::timestamptz))::int AS booked,
                 (count(*) FILTER (WHERE done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz))::int AS done
          FROM analysis.sessions WHERE crm_id IS NOT NULL GROUP BY crm_id`,
        sql<SlotsOf[]>`
          SELECT counsellor_id AS staff_id,
                 (count(*) FILTER (WHERE state <> 'cancelled' AND on_date >= ${d1}::date AND on_date <= ${d2}::date))::int AS slots,
                 (count(*) FILTER (WHERE state = 'done' AND done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz))::int AS done,
                 (count(*) FILTER (WHERE state = 'not_marked_done'))::int AS not_marked,
                 (count(*) FILTER (WHERE cancelled_at >= ${s}::timestamptz AND cancelled_at < ${e}::timestamptz))::int AS cancelled,
                 coalesce(sum(reschedules) FILTER (WHERE on_date >= ${d1}::date AND on_date <= ${d2}::date), 0)::int AS reschedules
          FROM analysis.presentations WHERE counsellor_id IS NOT NULL GROUP BY counsellor_id`,
        sql<SlotsOf[]>`
          SELECT counsellor_id AS staff_id,
                 (count(*) FILTER (WHERE on_date >= ${d1}::date AND on_date <= ${d2}::date))::int AS slots,
                 (count(*) FILTER (WHERE state = 'done' AND done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz))::int AS done,
                 (count(*) FILTER (WHERE state = 'not_marked_done'))::int AS not_marked,
                 0 AS cancelled,
                 coalesce(sum(reschedules) FILTER (WHERE on_date >= ${d1}::date AND on_date <= ${d2}::date), 0)::int AS reschedules
          FROM analysis.sessions WHERE counsellor_id IS NOT NULL GROUP BY counsellor_id`,
        sql<BecameOf[]>`
          SELECT counsellor_id AS staff_id,
                 (count(*) FILTER (WHERE presentation_done_at >= ${s}::timestamptz AND presentation_done_at < ${e}::timestamptz))::int AS presented,
                 (count(*) FILTER (WHERE presentation_done_at >= ${s}::timestamptz AND presentation_done_at < ${e}::timestamptz AND package_started_at IS NOT NULL))::int AS became_package
          FROM analysis.purchases WHERE counsellor_id IS NOT NULL GROUP BY counsellor_id`,
      ]);
      const data: ScorecardData = { clients, crmClients, counsellorClients, journeys, assessmentMoney, packageMoneyBefore, packageMoneyAfter, calls, made, tasks, packages, crmSessions, presentations, sessions, became };
      return { named, role, everyone, data };
    });
    const teams: readonly Team[] = result.role ? [result.role] : args.team ? [args.team] : TEAMS;
    const staff = result.named ? [result.named] : result.everyone.filter((p) => (args.include_inactive === true || p.is_active) && (teams as readonly string[]).includes(p.role));
    const out = renderScorecard({ period, staff, teams, data: result.data, now });
    return result.named ? out.replace('**Team scorecard**', `**Scorecard of ${result.named.name} (${roleLabel(result.named.role)})**`) : out;
  },
});
