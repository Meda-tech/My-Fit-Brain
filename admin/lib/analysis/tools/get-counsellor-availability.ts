import { z } from 'zod';

import { read } from '../db';
import { addDays, daysIn, nextDays, nowLabel, resolvePeriod, weekdayLabel, type Period } from '../dates';
import { answer, table, type StaffName } from '../format';
import { findStaff, staffAs, staffInput } from './inputs';
import { AskAgain, defineTool } from './types';

// The counsellors' slots per day: free, booked and off (the Counsellor availability screen, as numbers).
// A booked slot is a report presentation or a package session; this tool never says whose.

export interface DayRow {
  counsellor_id: string;
  counsellor_name: string;
  day: string;
  slots_free: number;
  slots_booked: number;
  slots_off: number;
}

/** The most days one answer covers. */
export const AVAILABILITY_DAYS_MAX = 31;

function dayCell(r: DayRow | undefined): string {
  if (!r || r.slots_free + r.slots_booked + r.slots_off === 0) return 'No slots';
  if (r.slots_free === 0 && r.slots_booked === 0) return 'Off';
  return [`${r.slots_free} free`, `${r.slots_booked} booked`, r.slots_off > 0 ? `${r.slots_off} off` : null].filter(Boolean).join(' · ');
}

/** Pure: the slots as an answer. */
export function renderAvailability(input: { period: Period; staff: StaffName | null; rows: DayRow[]; slotMinutes: number | null; now: Date }): string {
  const { period, staff, rows, slotMinutes, now } = input;
  const head = `**Counsellor availability** · ${period.label}${staff ? ` · ${staff.name}` : ''}`;
  if (rows.length === 0) return answer(head, `As of ${nowLabel(now)}.`, 'No active counsellor has a slot in these days.');
  const counsellors = [...new Map(rows.map((r) => [r.counsellor_id, r.counsellor_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const days: string[] = [];
  for (let day = period.from; day <= period.to; day = addDays(day, 1)) days.push(day);
  const sum = (list: DayRow[], key: 'slots_free' | 'slots_booked' | 'slots_off') => list.reduce((a, r) => a + r[key], 0);
  const perCounsellor = counsellors.map(([id, name]) => {
    const mine = rows.filter((r) => r.counsellor_id === id);
    const usable = sum(mine, 'slots_free') + sum(mine, 'slots_booked');
    return [name, sum(mine, 'slots_free'), sum(mine, 'slots_booked'), sum(mine, 'slots_off'), usable > 0 ? `${Math.round((sum(mine, 'slots_booked') / usable) * 100)}%` : '—', mine.filter((r) => r.slots_free > 0).length];
  });
  const wide = counsellors.length <= 5;
  const perDay = wide
    ? table(
        ['Day', ...counsellors.map(([, name]) => name)],
        days.map((day) => [weekdayLabel(day), ...counsellors.map(([id]) => dayCell(rows.find((r) => r.counsellor_id === id && r.day === day)))]),
      )
    : table(
        ['Day', 'Counsellor', 'Free', 'Booked', 'Off'],
        rows.map((r) => [weekdayLabel(r.day), r.counsellor_name, r.slots_free, r.slots_booked, r.slots_off]),
      );
  return answer(
    head,
    `As of ${nowLabel(now)}.`,
    `**${sum(rows, 'slots_free')} free slots**, ${sum(rows, 'slots_booked')} booked, ${sum(rows, 'slots_off')} marked off${slotMinutes ? ` (a slot is ${slotMinutes} minutes)` : ''}.`,
    table(['Counsellor', 'Free', 'Booked', 'Off', 'Booked share of working slots', 'Days with a free slot'], perCounsellor),
    '**Per day**',
    perDay,
    'A booked slot is a report presentation or a package session. "Off" is time a super admin marked off; "No slots" is a day the counsellor does not work (Sunday, unless custom slots were added). Slots earlier today that have passed still count as free here. Report presentations can be booked only in the next 3 working days; sessions in this week and the next.',
  );
}

export const getCounsellorAvailability = defineTool({
  name: 'get_counsellor_availability',
  title: 'Counsellor availability',
  description:
    'How many slots each active counsellor has free, booked and marked off, per day. Without dates: today and the next 6 days. ' +
    'Answers "is there room for more presentations this week?", "how full is Preeti\'s week?", "which days have no free slot?". It gives numbers of slots only, never who is booked; for that use list_presentations or list_sessions.',
  input: z.object({
    days: z.number().int().min(1).max(AVAILABILITY_DAYS_MAX).optional().describe(`How many days from today (default 7, at most ${AVAILABILITY_DAYS_MAX}). Leave out when you give "from" / "to".`),
    from: z.string().optional().describe('First day, as YYYY-MM-DD (India date). Own dates win over "days".'),
    to: z.string().optional().describe('Last day, as YYYY-MM-DD, included.'),
    staff: staffInput.describe('Only this counsellor, by name.'),
  }),
  async run(args, { now }) {
    let period: Period;
    if (args.from || args.to) {
      if (args.from && !args.to) throw new AskAgain('Give "to" as well (the last day, as YYYY-MM-DD), or use "days" to count from today.');
      const result = resolvePeriod({ from: args.from, to: args.to }, now);
      if (!result.ok) throw new AskAgain(result.error);
      period = result.period;
      if (daysIn(period) > AVAILABILITY_DAYS_MAX) throw new AskAgain(`That is more than ${AVAILABILITY_DAYS_MAX} days. Ask for a shorter stretch.`);
    } else {
      period = nextDays(now, args.days ?? 7);
    }
    const d1 = period.from;
    const d2 = period.to;
    const data = await read(async (sql) => {
      const staff: StaffName | null = await findStaff(sql, args.staff);
      staffAs(staff, ['counsellor'], 'a counsellor');
      const counsellor = staff?.staff_id ?? null;
      const [rows, settings] = await Promise.all([
        sql<DayRow[]>`
          SELECT counsellor_id, counsellor_name, on_date::text AS day, slots_free, slots_booked, slots_off
          FROM analysis.counsellor_days(${d1}::date, ${d2}::date)
          WHERE (${counsellor}::uuid IS NULL OR counsellor_id = ${counsellor}::uuid)
          ORDER BY on_date, counsellor_name`,
        sql<{ slot_minutes: number | null }[]>`SELECT slot_minutes FROM analysis.settings LIMIT 1`,
      ]);
      return { staff, rows, slotMinutes: settings[0]?.slot_minutes ?? null };
    });
    if (data.staff && !data.staff.is_active) throw new AskAgain(`${data.staff.name} is inactive and has no slots. Use list_staff to see the active counsellors.`);
    return renderAvailability({ period, staff: data.staff, rows: data.rows, slotMinutes: data.slotMinutes, now });
  },
});
