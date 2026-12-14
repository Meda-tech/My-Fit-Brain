import { z } from 'zod';

import { read, type Reader } from '../db';
import { bucketLabel, bucketOf, bucketsIn, defaultEvery, nowLabel, type Every, type Period } from '../dates';
import { answer, rupees, table } from '../format';
import { everyInput, periodInput, periodOf } from './inputs';
import { AskAgain, defineTool } from './types';

// One or more numbers over time: per day, per week or per month. Each number has its own fixed query that gives the
// moments (and, for money, the amounts); they are put into days, weeks or months here, in India time.

export interface TrendPoint {
  at: Date;
  paise?: number;
}

type TrendRead = (sql: Reader, s: string, e: string, max: number) => Promise<TrendPoint[]>;

interface Metric {
  label: string;
  money?: boolean;
  read: TrendRead;
}

export const TREND_METRICS = {
  people_new: {
    label: 'People who came for the first time',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT first_seen_at AS at FROM analysis.people
      WHERE first_seen_at >= ${s}::timestamptz AND first_seen_at < ${e}::timestamptz LIMIT ${max}`,
  },
  registrations: {
    label: 'Clients registered',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT registered_at AS at FROM analysis.clients
      WHERE registered_at >= ${s}::timestamptz AND registered_at < ${e}::timestamptz LIMIT ${max}`,
  },
  payment_tries: {
    label: 'Assessment payment tries',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT tried_at AS at FROM analysis.assessment_payments
      WHERE tried_at >= ${s}::timestamptz AND tried_at < ${e}::timestamptz LIMIT ${max}`,
  },
  assessments_paid: {
    label: 'Assessments paid',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT paid_at AS at FROM analysis.assessment_payments
      WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz LIMIT ${max}`,
  },
  assessment_money: {
    label: 'Assessment money received',
    money: true,
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT paid_at AS at, amount_paise::float8 AS paise FROM analysis.assessment_payments
      WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz LIMIT ${max}`,
  },
  package_money: {
    label: 'Package money received',
    money: true,
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT paid_at AS at, amount_paise::float8 AS paise FROM analysis.package_payments
      WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz LIMIT ${max}`,
  },
  money_received: {
    label: 'Money received (all)',
    money: true,
    read: async (sql, s, e, max) => {
      const [a, b] = await Promise.all([
        sql<TrendPoint[]>`
          SELECT paid_at AS at, amount_paise::float8 AS paise FROM analysis.assessment_payments
          WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz LIMIT ${max}`,
        sql<TrendPoint[]>`
          SELECT paid_at AS at, amount_paise::float8 AS paise FROM analysis.package_payments
          WHERE received AND paid_at >= ${s}::timestamptz AND paid_at < ${e}::timestamptz LIMIT ${max}`,
      ]);
      return [...a, ...b];
    },
  },
  assessments_started: {
    label: 'Assessments started',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT assessment_started_at AS at FROM analysis.purchases
      WHERE assessment_started_at >= ${s}::timestamptz AND assessment_started_at < ${e}::timestamptz LIMIT ${max}`,
  },
  assessments_completed: {
    label: 'Assessments completed',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT assessment_completed_at AS at FROM analysis.purchases
      WHERE assessment_completed_at >= ${s}::timestamptz AND assessment_completed_at < ${e}::timestamptz LIMIT ${max}`,
  },
  presentations_booked: {
    label: 'Report presentations booked',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT booked_at AS at FROM analysis.presentations
      WHERE status <> 'cancelled' AND booked_at >= ${s}::timestamptz AND booked_at < ${e}::timestamptz LIMIT ${max}`,
  },
  presentations_done: {
    label: 'Report presentations done',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT done_at AS at FROM analysis.presentations
      WHERE status <> 'cancelled' AND done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz LIMIT ${max}`,
  },
  packages_started: {
    label: 'Packages started',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT started_at AS at FROM analysis.packages
      WHERE started_at >= ${s}::timestamptz AND started_at < ${e}::timestamptz LIMIT ${max}`,
  },
  sessions_booked: {
    label: 'Sessions booked',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT booked_at AS at FROM analysis.sessions
      WHERE booked_at >= ${s}::timestamptz AND booked_at < ${e}::timestamptz LIMIT ${max}`,
  },
  sessions_done: {
    label: 'Sessions done',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT done_at AS at FROM analysis.sessions
      WHERE done_at >= ${s}::timestamptz AND done_at < ${e}::timestamptz LIMIT ${max}`,
  },
  calls_made: {
    label: 'Calls made by the team',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT at FROM analysis.call_attempts
      WHERE at >= ${s}::timestamptz AND at < ${e}::timestamptz LIMIT ${max}`,
  },
  not_interested: {
    label: 'Marked Not interested',
    read: (sql, s, e, max) => sql<TrendPoint[]>`
      SELECT not_interested_on AS at FROM analysis.purchases
      WHERE not_interested_on >= ${s}::timestamptz AND not_interested_on < ${e}::timestamptz LIMIT ${max}`,
  },
} satisfies Record<string, Metric>;

export type TrendMetric = keyof typeof TREND_METRICS;
export const TREND_METRIC_NAMES = Object.keys(TREND_METRICS) as [TrendMetric, ...TrendMetric[]];

export interface TrendSeries {
  metric: TrendMetric;
  points: TrendPoint[];
}

/** Pure: the moments as one row per day, week or month. */
export function renderTrend(period: Period, every: Every, series: TrendSeries[], cut: boolean, now: Date): string {
  const buckets = bucketsIn(period, every);
  const columns = series.map(({ metric, points }) => {
    const info: Metric = TREND_METRICS[metric];
    const sums = new Map<string, number>();
    for (const p of points) {
      const key = bucketOf(p.at, every);
      sums.set(key, (sums.get(key) ?? 0) + (info.money ? (p.paise ?? 0) : 1));
    }
    const total = [...sums.values()].reduce((a, b) => a + b, 0);
    const show = (v: number) => (info.money ? rupees(v) : v);
    return { label: info.label, cells: buckets.map((b) => show(sums.get(b) ?? 0)), total: show(total) };
  });
  const step = every === 'day' ? 'Day' : every === 'week' ? 'Week' : 'Month';
  return answer(
    `**Over time** · ${period.label} · per ${every}`,
    `As of ${nowLabel(now)}.`,
    table(
      [step, ...columns.map((c) => c.label)],
      [...buckets.map((b, i) => [bucketLabel(b, every), ...columns.map((c) => c.cells[i])]), ['**Total**', ...columns.map((c) => c.total)]],
    ),
    cut ? 'One of these numbers has more entries in this period than one answer can count; ask for a shorter period.' : null,
    `Each entry is counted on the India date it happened${every === 'week' ? '; a week runs Monday to Sunday (the first and last week may be part weeks)' : ''}. Money = received and not refunded, on the day it was paid.`,
  );
}

const TREND_MAX = 50_000;
const BUCKETS_MAX = 120;

export const getTrend = defineTool({
  name: 'get_trend',
  title: 'Numbers over time (per day, week or month)',
  description:
    'One or more numbers over time, one row per day, week or month, with a total: people who came, registrations, payment tries, assessments paid, money received (assessment, package or all), ' +
    'assessments started and completed, report presentations booked and done, packages started, sessions booked and done, calls made by the team, marked Not interested. ' +
    'Answers "how many paid each day this month?", "is money growing week by week?", "tries against payments per day". Ask for up to 6 numbers at once to see them side by side.',
  input: z.object({
    metrics: z
      .array(z.enum(TREND_METRIC_NAMES))
      .min(1)
      .max(6)
      .describe(`Which numbers, 1 to 6 of: ${TREND_METRIC_NAMES.join(', ')}.`),
    ...periodInput,
    every: everyInput,
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_30_days');
    const every = args.every ?? defaultEvery(period);
    if (bucketsIn(period, every).length > BUCKETS_MAX) {
      throw new AskAgain(`That would be more than ${BUCKETS_MAX} rows. Ask per week or per month ("every"), or for a shorter period.`);
    }
    const metrics = [...new Set(args.metrics)];
    const s = period.start;
    const e = period.end;
    const series = await read((sql) =>
      Promise.all(metrics.map(async (metric): Promise<TrendSeries> => ({ metric, points: await TREND_METRICS[metric].read(sql, s, e, TREND_MAX) }))),
    );
    return renderTrend(period, every, series, series.some((x) => x.points.length >= TREND_MAX), now);
  },
});
