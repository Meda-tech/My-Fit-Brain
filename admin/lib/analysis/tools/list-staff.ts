import { z } from 'zod';

import { STAFF_ROLES } from '../../options';
import { read } from '../db';
import { nowLabel } from '../dates';
import { answer, count, roleLabel, table } from '../format';
import { defineTool } from './types';

interface StaffRow {
  staff_id: string;
  name: string;
  role: string;
  is_active: boolean;
  clients: number | null;
  open_tasks: number;
  late_tasks: number;
}

const ROLE_ORDER: readonly string[] = ['coordinator', 'crm', 'counsellor', 'pc', 'analyst', 'super_admin'];

/** Pure: the rows as an answer. */
export function renderStaff(rows: StaffRow[], unassigned: { open: number; late: number }, now: Date): string {
  if (rows.length === 0) return 'No staff member matches that.';
  const sorted = [...rows].sort(
    (a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role) || Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name),
  );
  const anyInactive = sorted.some((r) => !r.is_active);
  return answer(
    `**The team** · ${count(sorted.filter((r) => r.is_active).length, 'active staff member')}${anyInactive ? `, ${sorted.filter((r) => !r.is_active).length} inactive` : ''} · as of ${nowLabel(now)}`,
    table(
      ['Name', 'Role', 'Active', 'Clients', 'Open tasks', 'Late now'],
      sorted.map((r) => [r.name, roleLabel(r.role), r.is_active ? 'Yes' : 'No', r.clients ?? '—', r.open_tasks, r.late_tasks]),
    ),
    unassigned.open > 0 ? `Not assigned to anyone yet: ${count(unassigned.open, 'open task')}, ${unassigned.late} late.` : null,
    'Clients = the clients a coordinator, a CRM person or a counsellor has today (a counsellor gets a client when a report presentation or a session is booked with them). Open tasks = calls to make, and for counsellors the report presentations and sessions not marked done yet.',
  );
}

export const listStaff = defineTool({
  name: 'list_staff',
  title: 'The team',
  description:
    'Lists the staff of My Fit Brain with their role, how many clients each coordinator, CRM person and counsellor has today, and how many open and late tasks each has right now. ' +
    'Use it to see who is in the team, to find the right name for another tool, or for a quick look at who is behind.',
  input: z.object({
    role: z.enum(STAFF_ROLES).optional().describe('Only this role. super_admin = admin, pc = process coordinator.'),
    include_inactive: z.boolean().optional().describe('Also list staff who were made inactive (default: active staff only).'),
  }),
  async run(args, { now }) {
    const role = args.role ?? null;
    const everyone = args.include_inactive === true;
    const { rows, unassigned } = await read(async (sql) => {
      const [rows, unassigned] = await Promise.all([
        sql<StaffRow[]>`
          SELECT s.staff_id, s.name, s.role, s.is_active,
                 CASE s.role
                   WHEN 'coordinator' THEN (SELECT count(*)::int FROM analysis.clients c WHERE c.coordinator_id = s.staff_id)
                   WHEN 'crm' THEN (SELECT count(*)::int FROM analysis.clients c WHERE c.crm_id = s.staff_id)
                   WHEN 'counsellor' THEN (SELECT count(*)::int FROM analysis.client_counsellors x WHERE x.counsellor_id = s.staff_id)
                 END AS clients,
                 (SELECT count(*)::int FROM analysis.open_tasks t WHERE t.owner_id = s.staff_id) AS open_tasks,
                 (SELECT count(*)::int FROM analysis.open_tasks t WHERE t.owner_id = s.staff_id AND t.late_now) AS late_tasks
          FROM analysis.staff s
          WHERE (${role}::text IS NULL OR s.role = ${role})
            AND (${everyone} OR s.is_active)`,
        sql<{ open: number; late: number }[]>`
          SELECT count(*)::int AS open, (count(*) FILTER (WHERE late_now))::int AS late
          FROM analysis.open_tasks WHERE owner_id IS NULL`,
      ]);
      return { rows, unassigned: unassigned[0] ?? { open: 0, late: 0 } };
    });
    return renderStaff(rows, role ? { open: 0, late: 0 } : unassigned, now);
  },
});
