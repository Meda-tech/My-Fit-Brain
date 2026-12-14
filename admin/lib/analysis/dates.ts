// Dates of the analysis connector (owner, 2026-12-12). Pure: no database, no Next.js.
// Everything a person asks is in India time; a day runs from midnight to midnight there.

const IST = '+05:30';
const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The ready periods a question can name. A week runs Monday to Sunday. */
export const PERIODS = ['today', 'yesterday', 'this_week', 'last_week', 'last_7_days', 'last_30_days', 'this_month', 'last_month', 'all_time'] as const;
export type PeriodName = (typeof PERIODS)[number];

export const PERIOD_LABELS: Record<PeriodName, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This week',
  last_week: 'Last week',
  last_7_days: 'Last 7 days',
  last_30_days: 'Last 30 days',
  this_month: 'This month',
  last_month: 'Last month',
  all_time: 'All time',
};

/** Nothing happened in the system before this day ("All time" starts here). */
export const FIRST_DAY = '2026-10-01';
/** The longest stretch of own dates one question may cover. */
export const MAX_DAYS = 366;

export interface Period {
  /** India dates, both included. */
  from: string;
  to: string;
  /** The same as instants: start included, end not. */
  start: string;
  end: string;
  /** "4 Dec 2026" · "Last 7 days (6 Dec 2026 to 12 Dec 2026)". */
  label: string;
}

export type PeriodResult = { ok: true; period: Period } | { ok: false; error: string };

/** The India date of a moment, "2026-12-04". */
export function istDay(at: Date): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
}

/** A YYYY-MM-DD that exists. */
export function isDay(text: unknown): text is string {
  const m = typeof text === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** The day n days after (or before) a day. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Midnight in India at the start of a day, as an instant. */
export function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00${IST}`);
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** The Monday of the week a day is in. */
export function weekMonday(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, weekday === 0 ? -6 : 1 - weekday);
}

/** "4 Dec 2026". */
export function dayLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function make(from: string, to: string, name?: PeriodName): Period {
  const days = from === to ? dayLabel(from) : `${dayLabel(from)} to ${dayLabel(to)}`;
  return {
    from,
    to,
    start: dayStart(from).toISOString(),
    end: dayStart(addDays(to, 1)).toISOString(),
    label: name ? `${PERIOD_LABELS[name]} (${days})` : days,
  };
}

/** The dates of a ready period, as of `now`. */
export function readyPeriod(name: PeriodName, now: Date): Period {
  const today = istDay(now);
  const monthStart = `${today.slice(0, 8)}01`;
  switch (name) {
    case 'today':
      return make(today, today, name);
    case 'yesterday':
      return make(addDays(today, -1), addDays(today, -1), name);
    case 'this_week':
      return make(weekMonday(today), today, name);
    case 'last_week': {
      const monday = addDays(weekMonday(today), -7);
      return make(monday, addDays(monday, 6), name);
    }
    case 'last_7_days':
      return make(addDays(today, -6), today, name);
    case 'last_30_days':
      return make(addDays(today, -29), today, name);
    case 'this_month':
      return make(monthStart, today, name);
    case 'last_month': {
      const lastDay = addDays(monthStart, -1);
      return make(`${lastDay.slice(0, 8)}01`, lastDay, name);
    }
    case 'all_time':
      return make(FIRST_DAY, today, name);
  }
}

/**
 * The period a question asks for. Own dates win over a ready period; one day = the same date in `from` and `to`;
 * `from` alone runs up to today. Nothing given = `fallback`.
 */
export function resolvePeriod(input: { period?: string; from?: string; to?: string }, now: Date, fallback: PeriodName = 'last_7_days'): PeriodResult {
  const today = istDay(now);
  if (input.from || input.to) {
    if (!input.from) return { ok: false, error: 'Give "from" as well (the first day, as YYYY-MM-DD). For one day use the same date in "from" and "to".' };
    if (!isDay(input.from)) return { ok: false, error: `"from" is not a date: use YYYY-MM-DD, for example ${today}.` };
    if (input.to && !isDay(input.to)) return { ok: false, error: `"to" is not a date: use YYYY-MM-DD, for example ${today}.` };
    const to = input.to ?? (input.from > today ? input.from : today);
    if (to < input.from) return { ok: false, error: '"to" is before "from".' };
    if (daysBetween(input.from, to) + 1 > MAX_DAYS) return { ok: false, error: `That is more than ${MAX_DAYS} days. Ask for a shorter stretch, or use the period "all_time".` };
    return { ok: true, period: make(input.from, to) };
  }
  if (input.period && !(PERIODS as readonly string[]).includes(input.period)) {
    return { ok: false, error: `"period" must be one of: ${PERIODS.join(', ')}.` };
  }
  return { ok: true, period: readyPeriod((input.period as PeriodName | undefined) ?? fallback, now) };
}

/** "4 Dec 2026, 4:10 pm" in India time; "—" for nothing. */
export function dateTime(at: string | Date | null | undefined): string {
  if (!at) return '—';
  const d = new Date(at);
  const day = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  return `${day}, ${time}`;
}

/** "4 Dec 2026" in India time; "—" for nothing. */
export function dateOnly(at: string | Date | null | undefined): string {
  return at ? dayLabel(istDay(new Date(at))) : '—';
}

/** "Sat, 12 Dec 2026, 4:10 pm (India time)": said once at the top of an answer. */
export function nowLabel(now: Date): string {
  const weekday = now.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' });
  return `${weekday}, ${dateTime(now)} (India time)`;
}

// --- Stretches next to a period, and buckets inside one ---------------------------------------------------------------

/** How many days a period covers. */
export function daysIn(period: Period): number {
  return daysBetween(period.from, period.to) + 1;
}

/** The stretch of the same length just before a period (to compare with). */
export function previousPeriod(period: Period): Period {
  const days = daysIn(period);
  const to = addDays(period.from, -1);
  const from = addDays(to, -(days - 1));
  const p = make(from, to);
  return { ...p, label: `the ${days === 1 ? 'day' : `${days} days`} before (${p.label})` };
}

/** Today and the days after it: "Next 7 days (13 Dec 2026 to 19 Dec 2026)". */
export function nextDays(now: Date, days: number): Period {
  const today = istDay(now);
  const p = make(today, addDays(today, days - 1));
  return { ...p, label: `Next ${days} days (${p.label})` };
}

/** One number per day, per week (Monday to Sunday) or per month. */
export const EVERY = ['day', 'week', 'month'] as const;
export type Every = (typeof EVERY)[number];

/** The step that reads well for a period: days up to a month, weeks up to four months, then months. */
export function defaultEvery(period: Period): Every {
  const days = daysIn(period);
  return days <= 31 ? 'day' : days <= 120 ? 'week' : 'month';
}

/** The bucket a day falls in: the day itself, the Monday of its week, or "2026-12". */
export function bucketOfDay(day: string, every: Every): string {
  return every === 'day' ? day : every === 'week' ? weekMonday(day) : day.slice(0, 7);
}

/** The bucket a moment falls in (India time). */
export function bucketOf(at: string | Date, every: Every): string {
  return bucketOfDay(istDay(new Date(at)), every);
}

/** Every bucket of a period, in order, also the empty ones. */
export function bucketsIn(period: Period, every: Every): string[] {
  const out: string[] = [];
  for (let day = period.from; day <= period.to; day = addDays(day, 1)) {
    const key = bucketOfDay(day, every);
    if (out[out.length - 1] !== key) out.push(key);
  }
  return out;
}

/** "4 Dec 2026" · "Week of 30 Nov 2026" · "Dec 2026". */
export function bucketLabel(key: string, every: Every): string {
  if (every === 'day') return dayLabel(key);
  if (every === 'week') return `Week of ${dayLabel(key)}`;
  return new Date(`${key}-15T12:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** "Sat, 12 Dec 2026" for a date. */
export function weekdayLabel(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'UTC' });
  return `${weekday}, ${dayLabel(day)}`;
}
