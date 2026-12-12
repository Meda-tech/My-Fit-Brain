import { z } from 'zod';

import { read } from '../db';
import { nowLabel, type Period } from '../dates';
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

/** Pure: the numbers as an answer. */
export function renderOverview(period: Period, n: OverviewNumbers, stages: StageCount[], tasks: TeamTasks[], now: Date): string {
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

  return answer(
    `**Overview** · ${period.label}`,
    `As of ${nowLabel(now)}.`,
    table(
      ['In this period', 'Number'],
      [
        ['People who came for the first time', `${n.people_new}${n.people_new > 0 ? ` (${n.people_new_registered} registered so far)` : ''}`],
        ['Clients registered', n.registered],
        ['Assessment payment tries (paid or not)', n.tries > 0 ? `${n.tries} by ${count(n.tries_people, 'person', 'people')}` : 0],
        ['Assessment payments received', `${n.assessment_paid} · ${rupees(n.assessment_paise)}`],
        ['Package payments received', `${n.package_paid} · ${rupees(n.package_paise)}`],
        ['Money received in total', rupees(n.assessment_paise + n.package_paise)],
        ['Assessments completed', n.completed],
        ['Report presentations booked', n.presentations_booked],
        ['Report presentations done', n.presentations_done],
        ['Packages started', n.packages_started],
        ['Sessions done', n.sessions_done],
        ['Marked Not interested', n.not_interested],
        ['Stopped at registration as under 18', n.under_18],
        ['Calls made by the team', n.calls_made > 0 ? `${n.calls_made} · on time: ${share(n.calls_on_time, n.calls_made)}` : 0],
      ],
    ),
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
    'Also where every purchase stands right now (by stage) and how many tasks are open and late. Start here for "how is the business doing" or "how many came".',
  input: z.object({ ...periodInput }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_7_days');
    const s = period.start;
    const e = period.end;
    const data = await read(async (sql) => {
      const [numbers, stages, tasks] = await Promise.all([
        sql<OverviewNumbers[]>`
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
            (SELECT count(*)::int FROM analysis.call_attempts WHERE on_time AND at >= ${s}::timestamptz AND at < ${e}::timestamptz) AS calls_on_time`,
        sql<StageCount[]>`
          SELECT stage_now, not_interested_at, count(*)::int AS n
          FROM analysis.purchases GROUP BY stage_now, not_interested_at`,
        sql<TeamTasks[]>`
          SELECT team, count(*)::int AS open, (count(*) FILTER (WHERE late_now))::int AS late
          FROM analysis.open_tasks GROUP BY team`,
      ]);
      return { numbers: numbers[0], stages, tasks };
    });
    return renderOverview(period, data.numbers, data.stages, data.tasks, now);
  },
});
