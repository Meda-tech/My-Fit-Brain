import { z } from 'zod';

import { read, type Reader } from '../db';
import { FIRST_DAY, nowLabel, previousPeriod, type Period } from '../dates';
import { STAGES_NOW, TEAMS, TEAM_LABELS, answer, callKindLabel, count, rupees, share, stageLabel, table, type Team } from '../format';
import { periodInput, periodOf } from './inputs';
import { defineTool } from './types';

export interface OverviewNumbers {
  people_new: number;
  people_new_registered: number;
  registered: number;
  tries: number;
  tries_people: number;
  assessment_paid: number;
  assessment_paise: number;
  package_paid: number;
  package_paise: number;
  completed: number;
  presentations_booked: number;
  presentations_done: number;
  packages_started: number;
  sessions_done: number;
  not_interested: number;
  under_18: number;
  calls_made: number;
  calls_on_time: number;
}

export interface StageCount {
  stage_now: string;
  not_interested_at: string | null;
  n: number;
}

export interface TeamTasks {
  team: string;
  open: number;
  late: number;
}

/** "+3 (+50%)" · "−₹7,000 (−40%)" · "same". */
export function changeText(value: number, before: number, money = false): string {
  const d = value - before;
  if (d === 0) return 'same';
  const sign = d > 0 ? '+' : '−';
  const size = money ? rupees(Math.abs(d)) : String(Math.abs(d));
  return before > 0 ? `${sign}${size} (${sign}${Math.round((Math.abs(d) / before) * 100)}%)` : `${sign}${size}`;
}

/** The numbers of the same stretch just before, to compare with. */
export interface OverviewBefore {
  period: Period;
  n: OverviewNumbers;
}

/** Pure: the numbers as an answer. */
export function renderOverview(period: Period, n: OverviewNumbers, stages: StageCount[], tasks: TeamTasks[], now: Date, before: OverviewBefore | null = null): string {
  const going = new Map<string, number>();
  const left = new Map<string, number>();
  for (const s of stages) {
    if (s.not_interested_at) left.set(s.not_interested_at, (left.get(s.not_interested_at) ?? 0) + s.n);
    else going.set(s.stage_now, (going.get(s.stage_now) ?? 0) + s.n);
  }
  const leftTotal = [...left.values()].reduce((a, b) => a + b, 0);
  const stageRows = STAGES_NOW.filter((s) => (going.get(s) ?? 0) > 0).map((s) => [stageLabel(s), going.get(s) ?? 0]);
  if (leftTotal > 0) stageRows.push(['Not interested', leftTotal]);

  const open = tasks.reduce((a, t) => a + t.open, 0);
  const late = tasks.reduce((a, t) => a + t.late, 0);
  const teamLine = TEAMS.map((t) => {
    const row = tasks.find((x) => x.team === t);
    return row && row.open > 0 ? `${TEAM_LABELS[t as Team]} ${row.open} (${row.late} late)` : null;
  }).filter(Boolean);

  // One line per number: its name, how it reads, and the plain value the change is counted on.
  const lines = (x: OverviewNumbers): [string, string | number, number, boolean][] => [
    ['People who came for the first time', `${x.people_new}${x.people_new > 0 ? ` (${x.people_new_registered} registered so far)` : ''}`, x.people_new, false],
    ['Clients registered', x.registered, x.registered, false],
    ['Assessment payment tries (paid or not)', x.tries > 0 ? `${x.tries} by ${count(x.tries_people, 'person', 'people')}` : 0, x.tries, false],
    ['Assessment payments received', `${x.assessment_paid} · ${rupees(x.assessment_paise)}`, x.assessment_paise, true],
    ['Package payments received', `${x.package_paid} · ${rupees(x.package_paise)}`, x.package_paise, true],
    ['Money received in total', rupees(x.assessment_paise + x.package_paise), x.assessment_paise + x.package_paise, true],
    ['Assessments completed', x.completed, x.completed, false],
    ['Report presentations booked', x.presentations_booked, x.presentations_booked, false],
    ['Report presentations done', x.presentations_done, x.presentations_done, false],
    ['Packages started', x.packages_started, x.packages_started, false],
    ['Sessions done', x.sessions_done, x.sessions_done, false],
    ['Marked Not interested', x.not_interested, x.not_interested, false],
    ['Stopped at registration as under 18', x.under_18, x.under_18, false],
    ['Calls made by the team', x.calls_made > 0 ? `${x.calls_made} · on time: ${share(x.calls_on_time, x.calls_made)}` : 0, x.calls_made, false],
  ];
  const nowLines = lines(n);
  const beforeLines = before ? lines(before.n) : null;

  return answer(
    `**Overview** · ${period.label}`,
    `As of ${nowLabel(now)}.`,
    beforeLines
      ? table(
          ['In this period', 'Number', 'The stretch before', 'Change'],
          nowLines.map(([label, text, value, money], i) => [label, text, beforeLines[i][1], changeText(value, beforeLines[i][2], money)]),
        )
      : table(['In this period', 'Number'], nowLines.map(([label, text]) => [label, text])),
    before ? `"The stretch before" is ${before.period.label}. The change is counted on the first number of each line.` : null,
    '**Right now** (every assessment purchase and open try, whenever it began)',
    stageRows.length > 0 ? table(['Stage now', 'Purchases'], stageRows) : 'No purchases yet.',
    leftTotal > 0
      ? `Not interested was marked at: ${[...left.entries()].map(([kind, x]) => `${callKindLabel(kind)} ${x}`).join(', ')}.`
      : null,
    open > 0 ? `**Open tasks right now**: ${open}, of them ${late} late. ${teamLine.join(' · ')}.` : '**Open tasks right now**: none.',
    'Money received = paid and not refunded, counted on the day it was paid. "Before the system" = paid before the team started working in this system; those were not followed up here.',
  );
}

export const getOverview = defineTool({
  name: 'get_overview',
  title: 'Business overview',
  description:
    'The headline numbers of My Fit Brain for a period: how many people came, registered, tried to pay and paid, money received (assessments and packages), ' +
    'assessments completed, report presentations, packages started, sessions done, how many were marked Not interested, and calls made by the team. ' +
    'Next to each number the same number for the stretch of the same length just before, with the change. ' +
    'Also where every purchase stands right now (by stage) and how many tasks are open and late. Start here for "how is the business doing", "how many came" or "is this week better than last week".',
  input: z.object({
    ...periodInput,
    compare: z.boolean().optional().describe('Also show the same numbers for the stretch of the same length just before, with the change (default: yes; never for all_time).'),
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_7_days');
    const earlier = args.compare !== false && period.from > FIRST_DAY ? previousPeriod(period) : null;
    const data = await read(async (sql) => {
      const [numbers, beforeNumbers, stages, tasks] = await Promise.all([
        numbersOf(sql, period),
        earlier ? numbersOf(sql, earlier) : null,
        sql<StageCount[]>`
          SELECT stage_now, not_interested_at, count(*)::int AS n
          FROM analysis.purchases GROUP BY stage_now, not_interested_at`,
        sql<TeamTasks[]>`
          SELECT team, count(*)::int AS open, (count(*) FILTER (WHERE late_now))::int AS late
          FROM analysis.open_tasks GROUP BY team`,
      ]);
      return { numbers, beforeNumbers, stages, tasks };
    });
    const before = earlier && data.beforeNumbers ? { period: earlier, n: data.beforeNumbers } : null;
    return renderOverview(period, data.numbers, data.stages, data.tasks, now, before);
  },
});

/** The headline numbers of one stretch of time. */
async function numbersOf(sql: Reader, period: Period): Promise<OverviewNumbers> {
  const s = period.start;
  const e = period.end;
  const rows = await sql<OverviewNumbers[]>`
          SELECT
            (SELECT count(*)::int FROM analysis.people WHERE first_seen_at >= ${s}::timestamptz AND first_seen_at < ${e}::timestamptz) AS people_new,
            (SELECT count(*)::int FROM analysis.people WHERE first_seen_at >= ${s}::timestamptz AND first_seen_at < ${e}::timestamptz AND registered) AS people_new_registered,
            (SELECT count(*)::int FROM analysis.clients WHERE registered_at >= ${s}::timestamptz AND registered_at < ${e}::timestamptz) AS registered,
            (SELECT count(*)::int FROM analysis.assessment_payments WHERE tried_at >= ${s}::timestamptz AND tried_at < ${e}::timestamptz) AS tries,
            (SELECT count(DISTINCT person_id)::int FROM analysis.assessment_payments WHERE tried_at >= ${s}::timestamptz AND tried_at < ${e}::timestamptz) AS tries_people,
            (SELECT count(*)::int FROM analysis.assessment_payments WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz) AS assessment_paid,
            (SELECT coalesce(sum(amount_paise), 0)::float8 FROM analysis.assessment_payments WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz) AS assessment_paise,
            (SELECT count(*)::int FROM analysis.package_payments WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz) AS package_paid,
            (SELECT coalesce(sum(amount_paise), 0)::float8 FROM analysis.package_payments WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz) AS package_paise,
            (SELECT count(*)::int FROM analysis.purchases WHERE assessment_completed_at >= ${s}::timestamptz AND assessment_completed_at < ${e}::timestamptz) AS completed,
            (SELECT count(*)::int FROM analysis.presentations WHERE status <> 'cancelled' AND booked_at >= ${s}::timestamptz AND booked_at < ${e}::timestamptz) AS presentations_booked,
            (SELECT count(*)::int FROM analysis.presentations WHERE status <> 'cancelled' AND done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz) AS presentations_done,
            (SELECT count(*)::int FROM analysis.packages WHERE started_at >= ${s}::timestamptz AND started_at < ${e}::timestamptz) AS packages_started,
            (SELECT count(*)::int FROM analysis.sessions WHERE done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz) AS sessions_done,
            (SELECT count(*)::int FROM analysis.purchases WHERE not_interested_on >= ${s}::timestamptz AND not_interested_on < ${e}::timestamptz) AS not_interested,
            (SELECT count(*)::int FROM analysis.under_18_stops WHERE first_at >= ${s}::timestamptz AND first_at < ${e}::timestamptz) AS under_18,
            (SELECT count(*)::int FROM analysis.call_attempts WHERE at >= ${s}::timestamptz AND at < ${e}::timestamptz) AS calls_made,
            (SELECT count(*)::int FROM analysis.call_attempts WHERE on_time AND at >= ${s}::timestamptz AND at < ${e}::timestamptz) AS calls_on_time`;
  return rows[0];
}
