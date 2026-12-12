import { z } from 'zod';

import { lateMinutes, lateSpan, lateText } from '../../follow-ups';
import { read } from '../db';
import { dateTime, nowLabel } from '../dates';
import { TEAMS, TEAM_LABELS, answer, choiceLabel, clientLabel, count, moreNote, roleLabel, table, taskLabel, type StaffName, type Team } from '../format';
import { LIST_DEFAULT, findStaff, limitInput, staffInput } from './inputs';
import { defineTool } from './types';

// The same list as Admin → Team follow-ups: every task of the team that is open right now, and how late it is in
// WORKING time (Monday to Saturday, 9 am to 6 pm India time), so a task due on Saturday evening is not "39 hours
// late" on Monday morning.

export interface TaskRow {
  team: string;
  kind: string;
  session_no: number | null;
  owner_id: string | null;
  owner_name: string | null;
  client_name: string | null;
  mobile_ending: string | null;
  due_at: Date;
  calls_made: number;
  last_call_at: Date | null;
  last_call_choice: string | null;
}

interface Timed extends TaskRow {
  /** Working minutes late; -1 = not late. */
  late: number;
}

function soFar(t: TaskRow): string {
  if (t.team === 'counsellor') return 'Not marked done';
  if (t.calls_made === 0) return 'No call made yet';
  return `${count(t.calls_made, 'call')} made · last: ${choiceLabel(t.last_call_choice)}, ${dateTime(t.last_call_at)}`;
}

/** Pure: the rows as an answer. */
export function renderOpenTasks(input: {
  rows: TaskRow[];
  show: 'late' | 'all';
  limit: number;
  staff: StaffName | null;
  team: string | null;
  now: Date;
}): string {
  const { rows, show, limit, staff, team, now } = input;
  const filters = [staff ? `${staff.name} (${roleLabel(staff.role)})` : null, team ? TEAM_LABELS[team as Team] : null].filter(Boolean);
  const head = `**Open tasks right now**${filters.length > 0 ? ` · ${filters.join(' · ')}` : ''} · as of ${nowLabel(now)}`;
  if (rows.length === 0) return answer(head, 'No open tasks.');

  const timed: Timed[] = rows.map((r) => {
    const due = new Date(r.due_at);
    return { ...r, late: due.getTime() < now.getTime() ? lateMinutes(due.toISOString(), now) : -1 };
  });
  const lateRows = timed.filter((t) => t.late >= 0);

  // One line per person, most late first.
  const people = new Map<string, { name: string; team: string; open: number; late: number; longest: number }>();
  for (const t of timed) {
    const key = `${t.team}:${t.owner_id ?? ''}`;
    const p = people.get(key) ?? { name: t.owner_name ?? 'Not assigned yet', team: t.team, open: 0, late: 0, longest: -1 };
    p.open += 1;
    if (t.late >= 0) {
      p.late += 1;
      p.longest = Math.max(p.longest, t.late);
    }
    people.set(key, p);
  }
  const peopleRows = [...people.values()].sort(
    (a, b) => b.late - a.late || b.longest - a.longest || TEAMS.indexOf(a.team as Team) - TEAMS.indexOf(b.team as Team) || a.name.localeCompare(b.name),
  );

  const listed = (show === 'late' ? [...lateRows].sort((a, b) => b.late - a.late) : [...timed].sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime()));
  const shown = listed.slice(0, limit);

  return answer(
    head,
    `**${count(timed.length, 'open task')}, ${lateRows.length} late.**`,
    table(
      ['Person', 'Team', 'Open', 'Late', 'Longest late'],
      peopleRows.map((p) => [p.name, TEAM_LABELS[p.team as Team] ?? p.team, p.open, p.late, p.longest >= 0 ? lateSpan(p.longest) : '—']),
    ),
    show === 'late' ? (shown.length > 0 ? '**Late tasks** (most late first)' : 'Nothing is late.') : '**All open tasks** (by due time)',
    shown.length > 0
      ? table(
          ['Task', 'Whose', 'Client', show === 'late' ? 'Was due' : 'Due', 'Late by', 'So far'],
          shown.map((t) => [
            taskLabel(t.kind, t.session_no, t.team),
            t.owner_name ?? 'Not assigned yet',
            clientLabel(t.client_name, t.mobile_ending),
            dateTime(t.due_at),
            t.late >= 0 ? lateText(t.late) : 'Not late',
            soFar(t),
          ]),
        )
      : null,
    moreNote(shown.length, listed.length, 'one person or one team'),
    'Late is counted in working time (Monday to Saturday, 9 am to 6 pm India time). A call is late once its due time has passed; a report presentation or a session once its slot is over and it is not marked done.',
  );
}

export const getOpenTasks = defineTool({
  name: 'get_open_tasks',
  title: 'Open and late tasks',
  description:
    'What the team still has to do right now, and what is late: open calls of coordinators and CRM, and report presentations and sessions that counsellors have not marked done. ' +
    'Gives a count per person (open, late, longest late) and the list of tasks with the client (name and last 4 digits), the due time, how late it is in working time and the calls made so far. ' +
    'Answers "who is behind?", "what is pending with Reetu?", "which calls are overdue?". This is about now; for a past period use get_call_report.',
  input: z.object({
    team: z.enum(TEAMS).optional().describe('Only one team: coordinator, crm or counsellor.'),
    staff: staffInput,
    show: z.enum(['late', 'all']).optional().describe('late (default) lists only the late tasks; all lists every open task by due time. The counts per person always cover every open task.'),
    limit: limitInput,
  }),
  async run(args, { now }) {
    const team = args.team ?? null;
    const data = await read(async (sql) => {
      const staff = await findStaff(sql, args.staff);
      const who = staff?.staff_id ?? null;
      const rows = await sql<TaskRow[]>`
        SELECT team, kind, session_no, owner_id, owner_name, client_name, mobile_ending, due_at, calls_made, last_call_at, last_call_choice
        FROM analysis.open_tasks
        WHERE (${team}::text IS NULL OR team = ${team})
          AND (${who}::uuid IS NULL OR owner_id = ${who}::uuid)
        ORDER BY due_at
        LIMIT 5000`;
      return { staff, rows };
    });
    return renderOpenTasks({ rows: data.rows, show: args.show ?? 'late', limit: args.limit ?? LIST_DEFAULT, staff: data.staff, team, now });
  },
});
