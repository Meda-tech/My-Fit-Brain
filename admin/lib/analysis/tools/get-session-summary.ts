import { z } from 'zod';

import { read } from '../db';
import { bucketLabel, bucketOfDay, bucketsIn, defaultEvery, nowLabel, type Every, type Period } from '../dates';
import { answer, count, median, pct, table, type StaffName } from '../format';
import { everyInput, findStaff, periodInput, periodOf, staffAs, staffInput } from './inputs';
import { defineTool } from './types';

// The session programme in numbers: sessions per counsellor and per week in a period, and, over all started
// packages, how far clients get (who reaches Session 1, 2, 3 …) and the usual gap between two sessions.

export interface PeriodSession {
  counsellor_name: string | null;
  day: string;
  state: string;
  reschedules: number;
}

export interface AnySession {
  package_id: string;
  session_no: number;
  day: string;
  state: string;
}

export interface PackageFacts {
  n: number;
  finished: number;
  most: number;
}

const ROWS_MAX = 20_000;
const DAY_MS = 86_400_000;

/** Days between each done session and the done session before it, per package. */
export function sessionGaps(all: AnySession[]): number[] {
  const byPackage = new Map<string, AnySession[]>();
  for (const x of all) {
    if (x.state !== 'done') continue;
    const list = byPackage.get(x.package_id) ?? [];
    list.push(x);
    byPackage.set(x.package_id, list);
  }
  const gaps: number[] = [];
  for (const list of byPackage.values()) {
    list.sort((a, b) => a.session_no - b.session_no);
    for (let i = 1; i < list.length; i += 1) {
      if (list[i].session_no !== list[i - 1].session_no + 1) continue;
      gaps.push(Math.round((Date.parse(`${list[i].day}T00:00:00Z`) - Date.parse(`${list[i - 1].day}T00:00:00Z`)) / DAY_MS));
    }
  }
  return gaps;
}

/** Pure: the numbers as an answer. */
export function renderSessionSummary(input: {
  period: Period;
  every: Every;
  staff: StaffName | null;
  inPeriod: PeriodSession[];
  all: AnySession[];
  packages: PackageFacts;
  /** false when one counsellor was named: "how far packages get" is about whole packages, not one counsellor. */
  showProgress: boolean;
  cut: boolean;
  now: Date;
}): string {
  const { period, every, staff, inPeriod, all, packages, showProgress, cut, now } = input;
  const head = `**Sessions summary** · slot date in ${period.label}${staff ? ` · ${staff.name}` : ''}`;
  const is = (state: string) => (x: { state: string }) => x.state === state;
  const done = inPeriod.filter(is('done')).length;
  const notMarked = inPeriod.filter(is('not_marked_done')).length;
  const upcoming = inPeriod.filter(is('upcoming')).length;
  const moved = inPeriod.reduce((a, x) => a + x.reschedules, 0);

  const names = [...new Set(inPeriod.map((x) => x.counsellor_name ?? '—'))].sort((a, b) => a.localeCompare(b));
  const byCounsellor = names.map((n) => {
    const rows = inPeriod.filter((x) => (x.counsellor_name ?? '—') === n);
    return [n, rows.length, rows.filter(is('done')).length, rows.filter(is('not_marked_done')).length, rows.filter(is('upcoming')).length, rows.reduce((a, x) => a + x.reschedules, 0)];
  });

  const buckets = bucketsIn(period, every);
  const byBucket = buckets.length <= 120
    ? buckets.map((key) => {
        const rows = inPeriod.filter((x) => bucketOfDay(x.day, every) === key);
        return [bucketLabel(key, every), rows.length, rows.filter(is('done')).length];
      })
    : null;

  const numbers = Array.from({ length: Math.max(packages.most, ...all.map((x) => x.session_no), 0) }, (_v, i) => i + 1);
  const progress = numbers.map((no) => {
    const rows = all.filter((x) => x.session_no === no);
    const doneNo = rows.filter(is('done')).length;
    return [`Session ${no}`, doneNo, pct(doneNo, packages.n), rows.length - doneNo];
  });
  const gaps = sessionGaps(all);
  const usual = median(gaps);

  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    inPeriod.length === 0
      ? 'No session has its slot in this period.'
      : `**${count(inPeriod.length, 'session')} in the period**: ${done} done, ${upcoming} upcoming, ${notMarked} not marked done (the slot is over). Reschedules: ${moved}.`,
    byCounsellor.length > 0 ? '**By counsellor**' : null,
    byCounsellor.length > 0 ? table(['Counsellor', 'Sessions', 'Done', 'Not marked done', 'Upcoming', 'Reschedules'], byCounsellor) : null,
    inPeriod.length > 0 && byBucket ? `**Per ${every}**` : null,
    inPeriod.length > 0 && byBucket ? table([every === 'day' ? 'Day' : every === 'week' ? 'Week' : 'Month', 'Sessions', 'Done'], byBucket) : null,
    showProgress ? `**How far packages have got** (all ${count(packages.n, 'started package')}, as of now; ${packages.finished} with every session done)` : null,
    showProgress && packages.n > 0 && progress.length > 0 ? table(['Session', 'Packages that have done it', 'Share of started packages', 'Booked, not done yet'], progress) : null,
    showProgress
      ? usual === null
        ? 'Usual gap between two sessions: not enough done sessions yet.'
        : `Usual gap between two sessions of a client: ${count(Math.round(usual), 'day')} (the middle value of ${count(gaps.length, 'pair')} of done sessions).`
      : 'How far packages get is about whole packages, so it is left out when one counsellor is named; ask without a counsellor to see it.',
    cut ? `Only the first ${ROWS_MAX.toLocaleString('en-IN')} sessions were read; ask for a shorter period for exact numbers.` : null,
    'A session is placed on its slot date. A client has one session a week at most, booked one at a time; a session can be booked only when the plan\'s amount for it is paid. Recent packages have not had time for later sessions, so a falling share is not only drop-off.',
  );
}

export const getSessionSummary = defineTool({
  name: 'get_session_summary',
  title: 'Sessions summary',
  description:
    'The counselling sessions in numbers. For a period (by slot date): sessions per counsellor (done, not marked done, upcoming, reschedules) and per day, week or month. ' +
    'Over all started packages: how many have done Session 1, 2, 3 … (how far clients get), how many finished every session, and the usual number of days between two sessions. ' +
    'Answers "how many sessions happened this month?", "where do clients stop in the package?", "how regular are the sessions?". For the sessions one by one use list_sessions.',
  input: z.object({
    ...periodInput,
    staff: staffInput.describe('Only the sessions of this counsellor, or of this CRM person\'s clients, by name.'),
    every: everyInput,
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'last_30_days');
    const every: Every = args.every ?? defaultEvery(period);
    const d1 = period.from;
    const d2 = period.to;
    const cap = ROWS_MAX + 1;
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const role = staffAs(staff, ['counsellor', 'crm'], 'a counsellor or a CRM person');
      const counsellor = role === 'counsellor' ? (staff?.staff_id ?? null) : null;
      const crm = role === 'crm' ? (staff?.staff_id ?? null) : null;
      const [inPeriod, all, packages] = await Promise.all([
        sql<PeriodSession[]>`
          SELECT counsellor_name, on_date::text AS day, state, reschedules
          FROM analysis.sessions
          WHERE on_date >= ${d1}::date AND on_date <= ${d2}::date
            AND (${counsellor}::uuid IS NULL OR counsellor_id = ${counsellor}::uuid)
            AND (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
          ORDER BY on_date, session_id
          LIMIT ${cap}`,
        sql<AnySession[]>`
          SELECT package_id, session_no, on_date::text AS day, state
          FROM analysis.sessions
          WHERE (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)
          ORDER BY on_date DESC, session_id
          LIMIT ${cap}`,
        sql<PackageFacts[]>`
          SELECT count(*)::int AS n,
                 (count(*) FILTER (WHERE sessions_done >= sessions_total))::int AS finished,
                 coalesce(max(sessions_total), 0)::int AS most
          FROM analysis.packages
          WHERE (${crm}::uuid IS NULL OR crm_id = ${crm}::uuid)`,
      ]);
      return { staff, role, inPeriod, all, packages: packages[0] ?? { n: 0, finished: 0, most: 0 } };
    });
    const cut = data.inPeriod.length > ROWS_MAX || data.all.length > ROWS_MAX;
    return renderSessionSummary({
      period,
      every,
      staff: data.staff,
      inPeriod: data.inPeriod.slice(0, ROWS_MAX),
      all: data.all.slice(0, ROWS_MAX),
      packages: data.packages,
      showProgress: data.role !== 'counsellor',
      cut,
      now,
    });
  },
});
