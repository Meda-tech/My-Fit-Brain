// Book presentation (step 4): grouping the free slots for the picker, and the words. No database access; the
// database lists the free slots (free_presentation_slots()) and books (presentation_book(), refuses a double booking).

import { dayLabel, slotRange } from './availability';

export interface FreeSlotRow {
  counsellor_id: string;
  counsellor_name: string;
  on_date: string;
  start_time: string;
  end_time: string;
}

export interface FreeDay {
  date: string;
  /** The first 2 dates that have free slots. The third can still be picked, no reason needed. */
  preferred: boolean;
  counsellors: { id: string; name: string; slots: { start: string; end: string }[] }[];
}

export const PREFERRED_DAYS = 2;
/** How far ahead the picker asks; the database cuts it to the next 3 working days (booking_last_day()). */
export const BOOKING_DAYS_AHEAD = 30;

/** Free slots grouped by date, then counsellor (by name), slots in time order. */
export function groupFreeSlots(rows: FreeSlotRow[], preferredDays = PREFERRED_DAYS): FreeDay[] {
  const days = new Map<string, Map<string, FreeDay['counsellors'][number]>>();
  const sorted = [...rows].sort(
    (a, b) => a.on_date.localeCompare(b.on_date) || a.counsellor_name.localeCompare(b.counsellor_name) || a.start_time.localeCompare(b.start_time)
  );
  for (const r of sorted) {
    const day = days.get(r.on_date) ?? new Map();
    const c = day.get(r.counsellor_id) ?? { id: r.counsellor_id, name: r.counsellor_name, slots: [] };
    c.slots.push({ start: r.start_time, end: r.end_time });
    day.set(r.counsellor_id, c);
    days.set(r.on_date, day);
  }
  return [...days.entries()].map(([date, counsellors], i) => ({ date, preferred: i < preferredDays, counsellors: [...counsellors.values()] }));
}

/**
 * "Mon, 23 Nov 2026, 10:00–10:30 am": the whole slot, start to end. Only the date when there is no slot (an old
 * purchase whose presentation a super admin marked done).
 */
export function presentationLabel(date: string, start: string | null, end: string | null): string {
  return start ? `${dayLabel(date)}, ${slotRange(start, end)}` : dayLabel(date);
}

/** Booked presentation of a purchase, as the screens show it. */
export interface Presentation {
  id: string;
  counsellor_id: string;
  counsellor_name: string | null;
  on_date: string;
  /** Empty when marked_by_admin (no slot). */
  start_time: string | null;
  end_time: string | null;
  /** An old purchase (before the system): a super admin marked the presentation done; on_date = when it happened. */
  marked_by_admin: boolean;
  booked_at: string;
  booked_by_name: string | null;
  /** Report presentation done (step 5): when and by whom. */
  done_at: string | null;
  done_by_name: string | null;
  /** Every reschedule, oldest first (presentation_booking_moves). */
  moves?: PresentationMove[];
}

/** One reschedule of a report presentation: from, to, why, who and when (names as they were). */
export interface PresentationMove {
  moved_at: string;
  moved_by_name: string | null;
  reason: string;
  from_counsellor_name: string | null;
  from_date: string;
  from_start: string;
  from_end: string;
  to_counsellor_name: string | null;
  to_date: string;
  to_start: string;
  to_end: string;
}

export const CANCEL_REASON_MIN = 3;
export const CANCEL_REASON_MAX = 300;
/** Reschedule presentation: the reason, same length as for a cancel (the database checks it again). */
export const RESCHEDULE_REASON_MIN = 3;
export const RESCHEDULE_REASON_MAX = 300;
