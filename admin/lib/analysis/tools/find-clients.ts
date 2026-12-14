import { z } from 'zod';

import { read } from '../db';
import { dateOnly, nowLabel, resolvePeriod, type Period } from '../dates';
import { answer, callKindLabel, clientLabel, count, pageNote, roleLabel, stageLabel, table, type StaffName } from '../format';
import { clientFilter, findStaff, limitInput, pageInput, pageOf, periodInput, staffAs, staffInput } from './inputs';
import { AskAgain, defineTool } from './types';

// Find a client by name or by the last 4 digits of the number, or list the clients a staff member has today.
// A client is a name and 4 digits: place, gender and age are never listed here (get_client_summary counts them).

export interface ClientRow {
  name: string | null;
  mobile_ending: string | null;
  registered_at: Date;
  coordinator_name: string | null;
  crm_name: string | null;
  counsellor_names: string | null;
  paid: number;
  unpaid: number;
  packages: number;
  latest_code: string | null;
  latest_stage: string | null;
  latest_left_at: string | null;
}

export interface UnregisteredRow {
  mobile_ending: string | null;
  first_seen_at: Date;
  tries: number;
}

function standing(r: ClientRow): string {
  if (!r.latest_code) return 'No purchase yet';
  if (r.latest_left_at) return `${r.latest_code}: Not interested (at the ${callKindLabel(r.latest_left_at)})`;
  return `${r.latest_code}: ${stageLabel(r.latest_stage)}`;
}

/** Pure: the rows as an answer. */
export function renderClients(input: {
  filters: string[];
  total: number;
  rows: ClientRow[];
  unregistered: UnregisteredRow[];
  page: number;
  limit: number;
  now: Date;
}): string {
  const { filters, total, rows, unregistered, page, limit, now } = input;
  const head = `**Clients**${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''}`;
  const others =
    unregistered.length > 0
      ? `Also: ${count(unregistered.length, 'number')} with this ending tried to pay but never registered (no name is known): ${unregistered
          .map((u) => `mobile ending ${u.mobile_ending}, first seen ${dateOnly(u.first_seen_at)}, ${count(u.tries, 'try', 'tries')}`)
          .join('; ')}.`
      : null;
  if (total === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No registered client matches.', others);
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${count(total, 'client')}** ${total === 1 ? 'matches' : 'match'}.`,
    rows.length > 0
      ? table(
          ['Client', 'Registered', 'Coordinator', 'CRM', 'Counsellor', 'Assessments paid', 'Open tries', 'Packages', 'Latest purchase stands at'],
          rows.map((r) => [
            clientLabel(r.name, r.mobile_ending),
            dateOnly(r.registered_at),
            r.coordinator_name ?? '—',
            r.crm_name ?? '—',
            r.counsellor_names ?? '—',
            r.paid,
            r.unpaid,
            r.packages,
            standing(r),
          ]),
        )
      : null,
    pageNote(rows.length, total, page, limit),
    others,
    'Coordinator, CRM and counsellor are who has the client today. For one client\'s whole story use get_client_timeline with the name and the last 4 digits.',
  );
}

export const findClients = defineTool({
  name: 'find_clients',
  title: 'Find clients',
  description:
    'Finds registered clients by name or by the last 4 digits of the mobile number, or lists the clients a coordinator, a CRM person or a counsellor has today, or the clients who registered in a period. ' +
    'Each client shows as a name and the last 4 digits, with their coordinator, CRM and counsellor, how many assessments they paid for, and where their latest purchase stands. ' +
    'Answers "find Asha", "who is the client ending 4521?", "which clients does Reetu have?". A whole phone number is never searched or shown.',
  input: z.object({
    search: z.string().max(80).optional().describe('A name or a part of it, the last 4 digits of the mobile number, or both ("Asha 4521").'),
    staff: staffInput.describe('Only the clients this coordinator, CRM person or counsellor has today, by name.'),
    ...periodInput,
    limit: limitInput,
    page: pageInput,
  }),
  async run(args, { now }) {
    const who = clientFilter(args.search);
    const name = who.name;
    const ending = who.ending;
    const dated = args.period !== undefined || args.from !== undefined || args.to !== undefined;
    let period: Period | null = null;
    if (dated) {
      const result = resolvePeriod(args, now, 'all_time');
      if (!result.ok) throw new AskAgain(result.error);
      period = result.period;
    }
    const s = period?.start ?? null;
    const e = period?.end ?? null;
    const { limit, page, offset } = pageOf(args);
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      const role = staffAs(staff, ['coordinator', 'crm', 'counsellor'], 'a coordinator, a CRM person or a counsellor');
      const coordinator = role === 'coordinator' ? (staff?.staff_id ?? null) : null;
      const crm = role === 'crm' ? (staff?.staff_id ?? null) : null;
      const counsellor = role === 'counsellor' ? (staff?.staff_id ?? null) : null;
      const [totals, rows, unregistered] = await Promise.all([
        sql<{ n: number }[]>`
          SELECT count(*)::int AS n
          FROM analysis.clients c
          WHERE (${name}::text IS NULL OR c.name ILIKE ${name})
            AND (${ending}::text IS NULL OR c.mobile_ending = ${ending})
            AND (${s}::timestamptz IS NULL OR (c.registered_at >= ${s}::timestamptz AND c.registered_at < ${e}::timestamptz))
            AND (${coordinator}::uuid IS NULL OR c.coordinator_id = ${coordinator}::uuid)
            AND (${crm}::uuid IS NULL OR c.crm_id = ${crm}::uuid)
            AND (${counsellor}::uuid IS NULL OR EXISTS (SELECT 1 FROM analysis.client_counsellors x WHERE x.client_id = c.client_id AND x.counsellor_id = ${counsellor}::uuid))`,
        sql<ClientRow[]>`
          SELECT c.name, c.mobile_ending, c.registered_at, c.coordinator_name, c.crm_name, c.counsellor_names,
                 (SELECT count(*)::int FROM analysis.purchases p WHERE p.person_id = c.person_id AND p.status = 'paid') AS paid,
                 (SELECT count(*)::int FROM analysis.purchases p WHERE p.person_id = c.person_id AND p.status = 'not_paid' AND p.not_interested_at IS NULL) AS unpaid,
                 (SELECT count(*)::int FROM analysis.packages k WHERE k.person_id = c.person_id) AS packages,
                 (SELECT p.assessment_code FROM analysis.purchases p WHERE p.person_id = c.person_id ORDER BY p.first_tried_at DESC LIMIT 1) AS latest_code,
                 (SELECT p.stage_now FROM analysis.purchases p WHERE p.person_id = c.person_id ORDER BY p.first_tried_at DESC LIMIT 1) AS latest_stage,
                 (SELECT p.not_interested_at FROM analysis.purchases p WHERE p.person_id = c.person_id ORDER BY p.first_tried_at DESC LIMIT 1) AS latest_left_at
          FROM analysis.clients c
          WHERE (${name}::text IS NULL OR c.name ILIKE ${name})
            AND (${ending}::text IS NULL OR c.mobile_ending = ${ending})
            AND (${s}::timestamptz IS NULL OR (c.registered_at >= ${s}::timestamptz AND c.registered_at < ${e}::timestamptz))
            AND (${coordinator}::uuid IS NULL OR c.coordinator_id = ${coordinator}::uuid)
            AND (${crm}::uuid IS NULL OR c.crm_id = ${crm}::uuid)
            AND (${counsellor}::uuid IS NULL OR EXISTS (SELECT 1 FROM analysis.client_counsellors x WHERE x.client_id = c.client_id AND x.counsellor_id = ${counsellor}::uuid))
          ORDER BY c.registered_at DESC, c.client_id
          LIMIT ${limit} OFFSET ${offset}`,
        // A number that only tried to pay has no name: it can be found by its last 4 digits alone.
        ending !== null && name === null && page === 1
          ? sql<UnregisteredRow[]>`
              SELECT p.mobile_ending, p.first_seen_at,
                     (SELECT count(*)::int FROM analysis.assessment_payments t WHERE t.person_id = p.person_id) AS tries
              FROM analysis.people p
              WHERE NOT p.registered AND p.mobile_ending = ${ending}
              ORDER BY p.first_seen_at DESC
              LIMIT 10`
          : [],
      ]);
      return { staff, total: totals[0]?.n ?? 0, rows, unregistered };
    });
    const filters = [
      who.text,
      data.staff ? `${roleLabel(data.staff.role).toLowerCase()}: ${data.staff.name}` : null,
      period ? `registered in ${period.label}` : null,
    ].filter((f): f is string => f !== null);
    return renderClients({ filters, total: data.total, rows: data.rows, unregistered: data.unregistered, page, limit, now });
  },
});
