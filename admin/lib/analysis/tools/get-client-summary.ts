import { z } from 'zod';

import { read } from '../db';
import { bucketLabel, bucketOf, nowLabel, type Period } from '../dates';
import { answer, count, pct, placeName, table, tally } from '../format';
import { periodInput, periodOf } from './inputs';
import { defineTool } from './types';

// Who our clients are, as COUNTS only: place, gender, age band and month of registration never appear next to a
// client's name anywhere in the connector.

export interface ClientFacts {
  gender: string | null;
  age_band: string | null;
  city: string | null;
  state: string | null;
  registered_at: Date;
  added_by_staff: boolean;
}

export interface CameCounts {
  came: number;
  registered: number;
}

const AGE_ORDER = ['18-24', '25-34', '35-44', '45-54', '55+', 'Not given'];

function counted(title: string, rows: [string, number][], total: number, top?: number): string {
  const shown = top && rows.length > top ? rows.slice(0, top) : rows;
  const rest = rows.slice(shown.length).reduce((a, [, n]) => a + n, 0);
  return table([title, 'Clients', 'Share'], [...shown, ...(rest > 0 ? [[`Other (${rows.length - shown.length} more)`, rest] as [string, number]] : [])].map(([k, n]) => [k, n, pct(n, total)]));
}

/** Pure: the clients as counts. */
export function renderClientSummary(input: { period: Period; clients: ClientFacts[]; came: CameCounts; under18: number; top: number; cut: boolean; now: Date }): string {
  const { period, clients, came, under18, top, cut, now } = input;
  const head = `**Who the clients are** · registered in ${period.label}`;
  const cameLine = `People who came for the first time in this period: ${came.came}, of them ${came.registered} registered so far. Stopped at registration as under 18: ${under18}.`;
  if (clients.length === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No client registered in this period.', cameLine);

  const total = clients.length;
  const byStaff = clients.filter((c) => c.added_by_staff).length;
  const ages = tally(clients, (c) => c.age_band ?? 'Not given').sort((a, b) => AGE_ORDER.indexOf(a[0]) - AGE_ORDER.indexOf(b[0]));
  const months = tally(clients, (c) => bucketOf(c.registered_at, 'month')).sort((a, b) => a[0].localeCompare(b[0]));

  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(total, 'client')} registered**${byStaff > 0 ? ` (${byStaff} added by staff, the rest registered themselves)` : ''}. ${cameLine}`,
    counted('Gender', tally(clients, (c) => c.gender?.trim() || 'Not given'), total),
    counted('Age band', ages, total),
    counted('State', tally(clients, (c) => placeName(c.state)), total, top),
    counted('City', tally(clients, (c) => placeName(c.city)), total, top),
    months.length > 1 ? table(['Month of registration', 'Clients'], months.map(([k, n]) => [bucketLabel(k, 'month'), n])) : null,
    cut ? 'There are more clients than one answer can count; ask for a shorter period.' : null,
    'These are counts only: the connector never shows a client\'s place, gender or age next to their name. Age is kept as a band. City and state are as the client typed them (the same place written in two ways may show twice).',
  );
}

const CLIENTS_MAX = 50_000;

export const getClientSummary = defineTool({
  name: 'get_client_summary',
  title: 'Who the clients are (counts)',
  description:
    'Counts of registered clients by gender, age band, state, city and month of registration, plus how many people came for the first time and how many were stopped as under 18. Counts only: no names. ' +
    'Answers "where do our clients come from?", "which age group comes most?", "how many women and men?". Without dates it covers everyone since the start.',
  input: z.object({
    ...periodInput,
    top: z.number().int().min(3).max(50).optional().describe('How many states and cities to list before the rest is summed as "Other" (default 15).'),
  }),
  async run(args, { now }) {
    const period = periodOf(args, now, 'all_time');
    const s = period.start;
    const e = period.end;
    const max = CLIENTS_MAX;
    const data = await read(async (sql) => {
      const [clients, came, stops] = await Promise.all([
        sql<ClientFacts[]>`
          SELECT gender, age_band, city, state, registered_at, added_by_staff
          FROM analysis.clients
          WHERE registered_at >= ${s}::timestamptz AND registered_at < ${e}::timestamptz
          LIMIT ${max}`,
        sql<CameCounts[]>`
          SELECT count(*)::int AS came, (count(*) FILTER (WHERE registered))::int AS registered
          FROM analysis.people
          WHERE first_seen_at >= ${s}::timestamptz AND first_seen_at < ${e}::timestamptz`,
        sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM analysis.under_18_stops
          WHERE first_at >= ${s}::timestamptz AND first_at < ${e}::timestamptz`,
      ]);
      return { clients, came: came[0] ?? { came: 0, registered: 0 }, under18: stops[0]?.n ?? 0 };
    });
    return renderClientSummary({ period, clients: data.clients, came: data.came, under18: data.under18, top: args.top ?? 15, cut: data.clients.length >= CLIENTS_MAX, now });
  },
});
