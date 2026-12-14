import { z } from 'zod';

import { read } from '../db';
import { dateOnly, dateTime, nowLabel } from '../dates';
import {
  answer,
  callKindLabel,
  choiceLabel,
  clientLabel,
  count,
  methodText,
  closedHow,
  paymentStateLabel,
  reasonLabel,
  rupees,
  slotText,
  stageLabel,
  table,
  taskLabel,
} from '../format';
import { clientFilter } from './inputs';
import { AskAgain, defineTool } from './types';

// One client's whole story in time order, from what the system keeps: tries and payments, the assessment's steps
// (times only, never an answer or a result), every call and call attempt (never a note), the report presentation,
// package payments and sessions (never a session note).

export interface PersonRow {
  person_id: string;
  name: string | null;
  mobile_ending: string | null;
  registered: boolean;
  first_seen_at: Date;
}

export interface TimelineData {
  client: { registered_at: Date; added_by_staff: boolean; coordinator_name: string | null; crm_name: string | null; counsellor_names: string | null } | null;
  purchases: {
    assessment_code: string;
    status: string;
    stage_now: string;
    not_interested_at: string | null;
    not_interested_on: Date | null;
    logged_in_at: Date | null;
    assessment_started_at: Date | null;
    assessment_completed_at: Date | null;
    before_system: boolean;
  }[];
  payments: {
    assessment_code: string;
    tried_at: Date;
    paid_at: Date | null;
    payment_state: string;
    manual: boolean;
    method: string | null;
    amount_paise: number;
    recorded_by_name: string | null;
  }[];
  calls: {
    kind: string;
    session_no: number | null;
    team: string;
    owner_name: string | null;
    shows_at: Date;
    first_due_at: Date | null;
    closed_at: Date | null;
    outcome: string | null;
    attempts: number;
  }[];
  attempts: {
    kind: string;
    session_no: number | null;
    team: string;
    at: Date;
    made_by_name: string | null;
    choice: string | null;
    reason: string | null;
    follow_up_at: Date | null;
    on_time: boolean | null;
  }[];
  presentations: {
    counsellor_name: string | null;
    day: string | null;
    start_time: string | null;
    end_time: string | null;
    booked_at: Date;
    booked_by_name: string | null;
    cancelled_at: Date | null;
    cancelled_by_name: string | null;
    done_at: Date | null;
    done_by_name: string | null;
    marked_by_admin: boolean;
    reschedules: number;
  }[];
  packagePayments: {
    tried_at: Date;
    paid_at: Date | null;
    payment_state: string;
    manual: boolean;
    method: string | null;
    amount_paise: number;
    recorded_by_name: string | null;
  }[];
  packages: {
    package_name: string | null;
    crm_name: string | null;
    started_at: Date;
    total_paise: number;
    paid_paise: number;
    remaining_paise: number;
    sessions_total: number | null;
    sessions_done: number;
  }[];
  sessions: {
    session_no: number;
    counsellor_name: string | null;
    day: string | null;
    start_time: string | null;
    end_time: string | null;
    booked_at: Date;
    booked_by_name: string | null;
    done_at: Date | null;
    done_by_name: string | null;
    reschedules: number;
  }[];
}

interface Event {
  at: Date;
  what: string;
  who: string | null;
}

const EVENTS_MAX = 250;

/** Pure: everything kept about one person as a list of events, oldest first. */
export function timelineEvents(person: PersonRow, d: TimelineData): Event[] {
  const events: Event[] = [];
  const add = (at: Date | null | undefined, what: string, who: string | null = null) => {
    if (at) events.push({ at: new Date(at), what, who });
  };

  if (d.client) add(d.client.registered_at, d.client.added_by_staff ? 'Client record added by staff' : 'Logged in and registered', d.client.added_by_staff ? 'Staff' : 'Client');

  for (const p of d.payments) {
    const how = methodText(p.manual, p.method);
    if (p.paid_at) {
      const note = p.payment_state === 'paid' ? '' : ` (now: ${paymentStateLabel(p.payment_state)})`;
      if (!p.manual && p.tried_at.getTime() < p.paid_at.getTime() - 60_000) add(p.tried_at, `Started paying for ${p.assessment_code} on the pay page`, 'Client');
      add(p.paid_at, `Paid ${rupees(p.amount_paise)} for ${p.assessment_code} · ${how}${note}`, p.manual ? (p.recorded_by_name ?? 'Staff') : 'Client');
    } else {
      add(p.tried_at, `Tried to pay for ${p.assessment_code} on the pay page: ${paymentStateLabel(p.payment_state)}`, 'Client');
    }
  }

  for (const p of d.purchases) {
    add(p.logged_in_at, `Logged in after paying for ${p.assessment_code}`, 'Client');
    add(p.assessment_started_at, `Started the ${p.assessment_code} assessment`, 'Client');
    add(p.assessment_completed_at, `Completed the ${p.assessment_code} assessment`, 'Client');
  }

  for (const c of d.calls) {
    const label = taskLabel(c.kind, c.session_no, c.team);
    add(c.shows_at, `${label} given${c.first_due_at ? ` (due ${dateTime(c.first_due_at)})` : ''}`, c.owner_name ?? 'Not assigned yet');
    const how = closedHow(c.kind, c.outcome);
    if (c.closed_at) add(c.closed_at, `${label} closed: ${how}${c.attempts === 0 ? ' (no call was made)' : ''}`, null);
  }
  for (const a of d.attempts) {
    const parts = [
      `${taskLabel(a.kind, a.session_no, a.team)} made: ${choiceLabel(a.choice)}`,
      a.reason ? `reason: ${reasonLabel(a.reason)}` : null,
      a.follow_up_at ? `next call ${dateTime(a.follow_up_at)}` : null,
      a.on_time === true ? 'on time' : a.on_time === false ? 'late' : null,
    ].filter(Boolean);
    add(a.at, parts.join(' · '), a.made_by_name ?? 'Unknown');
  }

  for (const b of d.presentations) {
    const slot = slotText(b.day, b.start_time, b.end_time);
    if (b.marked_by_admin) {
      add(b.done_at ?? b.booked_at, `Report presentation marked done by an admin (it took place on ${slot}, with ${b.counsellor_name ?? 'a counsellor'})`, b.done_by_name ?? b.booked_by_name);
      continue;
    }
    add(b.booked_at, `Report presentation booked with ${b.counsellor_name ?? 'a counsellor'} for ${slot}${b.reschedules > 0 ? ` (the slot after ${count(b.reschedules, 'reschedule')})` : ''}`, b.booked_by_name);
    add(b.cancelled_at, 'Report presentation booking cancelled', b.cancelled_by_name);
    add(b.done_at, 'Report presentation done', b.done_by_name);
  }

  for (const p of d.packagePayments) {
    const how = methodText(p.manual, p.method);
    if (p.paid_at) {
      const note = p.payment_state === 'paid' ? '' : ` (now: ${paymentStateLabel(p.payment_state)})`;
      add(p.paid_at, `Package payment ${rupees(p.amount_paise)} · ${how}${note}`, p.manual ? (p.recorded_by_name ?? 'Staff') : 'Client');
    } else {
      add(p.tried_at, `Tried a package payment of ${rupees(p.amount_paise)}: ${paymentStateLabel(p.payment_state)}`, 'Client');
    }
  }
  for (const k of d.packages) add(k.started_at, `Package started: ${k.package_name ?? 'Counselling package'} (${rupees(k.total_paise)})`, k.crm_name ? `CRM: ${k.crm_name}` : null);

  for (const x of d.sessions) {
    add(x.booked_at, `Session ${x.session_no} booked with ${x.counsellor_name ?? 'a counsellor'} for ${slotText(x.day, x.start_time, x.end_time)}${x.reschedules > 0 ? ` (the slot after ${count(x.reschedules, 'reschedule')})` : ''}`, x.booked_by_name);
    add(x.done_at, `Session ${x.session_no} done`, x.done_by_name);
  }

  for (const p of d.purchases) {
    if (p.not_interested_at) add(p.not_interested_on, `Marked Not interested for ${p.assessment_code} (at the ${callKindLabel(p.not_interested_at)})`, null);
  }

  if (events.length === 0) add(person.first_seen_at, 'First seen', null);
  return events.sort((a, b) => a.at.getTime() - b.at.getTime());
}

/** Pure: one person's story as an answer. */
export function renderTimeline(person: PersonRow, d: TimelineData, sameLabel: number, now: Date): string {
  const events = timelineEvents(person, d);
  const shown = events.slice(-EVENTS_MAX);
  const stands = d.purchases.map((p) => {
    const where = p.not_interested_at ? `Not interested (at the ${callKindLabel(p.not_interested_at)})` : stageLabel(p.stage_now);
    return `${p.assessment_code}: ${where}`;
  });
  const packs = d.packages.map(
    (k) => `Package: ${rupees(k.paid_paise)} paid of ${rupees(k.total_paise)}${k.remaining_paise > 0 ? `, ${rupees(k.remaining_paise)} remaining` : ', fully paid'} · ${k.sessions_done} of ${k.sessions_total ?? '—'} sessions done`,
  );
  return answer(
    `**${clientLabel(person.name, person.mobile_ending)}**`,
    `As of ${nowLabel(now)}.`,
    [
      d.client ? `Registered ${dateOnly(d.client.registered_at)}.` : 'Never registered (tried to pay only).',
      d.client ? `Coordinator: ${d.client.coordinator_name ?? '—'} · CRM: ${d.client.crm_name ?? '—'} · Counsellor: ${d.client.counsellor_names ?? '—'}.` : null,
      stands.length > 0 ? `Stands at: ${stands.join('; ')}.` : null,
      ...packs,
    ]
      .filter(Boolean)
      .join('\n'),
    table(
      ['When', 'What happened', 'Who'],
      shown.map((ev) => [dateTime(ev.at), ev.what, ev.who ?? '—']),
    ),
    events.length > shown.length ? `Only the latest ${shown.length} of ${events.length} entries are shown.` : null,
    sameLabel > 1 ? `${sameLabel} people share this name and number ending; this is the one seen most recently.` : null,
    'Calls show who has the client today as the owner; each call made shows who made it. Notes, assessment answers and reports are not part of this.',
  );
}

export const getClientTimeline = defineTool({
  name: 'get_client_timeline',
  title: 'One client\'s whole story',
  description:
    'Everything the system keeps about ONE client, in time order: payment tries and payments, logged in, assessment started and completed, every call given to the team and every call made (choice, fixed reason, follow-up, on time or late), ' +
    'the report presentation, package payments, package start and each session. Also who has the client today and where each purchase stands. ' +
    'Answers "what happened with Asha?", "why is this client stuck?", "how many times did we call them?". Give the name, the last 4 digits, or both. No notes, answers or reports.',
  input: z.object({
    client: z.string().min(2).max(80).describe('The client: a name or a part of it, the last 4 digits of the mobile number, or both ("Asha 4521"). Use find_clients first when unsure.'),
  }),
  async run(args, { now }) {
    const who = clientFilter(args.client);
    const name = who.name;
    const ending = who.ending;
    if (name === null && ending === null) throw new AskAgain('Say which client: a name, the last 4 digits of the mobile number, or both.');
    const data = await read(async (sql) => {
      const people = await sql<PersonRow[]>`
        SELECT p.person_id, p.name, p.mobile_ending, p.registered, p.first_seen_at
        FROM analysis.people p
        WHERE (${name}::text IS NULL OR p.name ILIKE ${name})
          AND (${ending}::text IS NULL OR p.mobile_ending = ${ending})
        ORDER BY p.registered DESC, p.first_seen_at DESC
        LIMIT 12`;
      if (people.length === 0) throw new AskAgain(`Nobody matches ${who.text?.replace(/^client: /, '') ?? 'that'}. Use find_clients to look for the right name or number ending.`);
      const labels = new Set(people.map((p) => clientLabel(p.name, p.mobile_ending)));
      if (labels.size > 1) {
        throw new AskAgain(`More than one person matches: ${[...labels].join('; ')}${people.length === 12 ? '; and maybe more' : ''}. Ask again with the name and the last 4 digits of the one you mean.`);
      }
      const person = people[0];
      const pid = person.person_id;
      const [client, purchases, payments, calls, attempts, presentations, packagePayments, packages, sessions] = await Promise.all([
        sql<NonNullable<TimelineData['client']>[]>`
          SELECT registered_at, added_by_staff, coordinator_name, crm_name, counsellor_names
          FROM analysis.clients WHERE person_id = ${pid}::uuid ORDER BY registered_at LIMIT 1`,
        sql<TimelineData['purchases']>`
          SELECT assessment_code, status, stage_now, not_interested_at, not_interested_on, logged_in_at,
                 assessment_started_at, assessment_completed_at, before_system
          FROM analysis.purchases WHERE person_id = ${pid}::uuid ORDER BY first_tried_at LIMIT 100`,
        sql<TimelineData['payments']>`
          SELECT assessment_code, tried_at, paid_at, payment_state, manual, method, amount_paise, recorded_by_name
          FROM analysis.assessment_payments WHERE person_id = ${pid}::uuid ORDER BY tried_at LIMIT 200`,
        sql<TimelineData['calls']>`
          SELECT kind, session_no, team, owner_name, shows_at, first_due_at, closed_at, outcome, attempts
          FROM analysis.calls WHERE person_id = ${pid}::uuid AND response <> 'no_call_due' ORDER BY shows_at LIMIT 200`,
        sql<TimelineData['attempts']>`
          SELECT kind, session_no, team, at, made_by_name, choice, reason, follow_up_at, on_time
          FROM analysis.call_attempts WHERE person_id = ${pid}::uuid ORDER BY at LIMIT 300`,
        sql<TimelineData['presentations']>`
          SELECT counsellor_name, on_date::text AS day, start_time::text AS start_time, end_time::text AS end_time,
                 booked_at, booked_by_name, cancelled_at, cancelled_by_name, done_at, done_by_name, marked_by_admin, reschedules
          FROM analysis.presentations WHERE person_id = ${pid}::uuid ORDER BY booked_at LIMIT 50`,
        sql<TimelineData['packagePayments']>`
          SELECT tried_at, paid_at, payment_state, manual, method, amount_paise, recorded_by_name
          FROM analysis.package_payments WHERE person_id = ${pid}::uuid ORDER BY tried_at LIMIT 200`,
        sql<TimelineData['packages']>`
          SELECT package_name, crm_name, started_at, total_paise::float8 AS total_paise, paid_paise::float8 AS paid_paise,
                 remaining_paise::float8 AS remaining_paise, sessions_total, sessions_done
          FROM analysis.packages WHERE person_id = ${pid}::uuid ORDER BY started_at LIMIT 20`,
        sql<TimelineData['sessions']>`
          SELECT session_no, counsellor_name, on_date::text AS day, start_time::text AS start_time, end_time::text AS end_time,
                 booked_at, booked_by_name, done_at, done_by_name, reschedules
          FROM analysis.sessions WHERE person_id = ${pid}::uuid ORDER BY session_no LIMIT 100`,
      ]);
      return { person, same: people.length, d: { client: client[0] ?? null, purchases, payments, calls, attempts, presentations, packagePayments, packages, sessions } };
    });
    return renderTimeline(data.person, data.d, data.same, now);
  },
});
