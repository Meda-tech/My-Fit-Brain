// Team follow-ups (owner, 2026-12-03): the process coordinator's dashboard. No database access here: the words and
// the small rules of the screen. The tasks come from pc_tasks() (migration 20261203100000_pc_follow_ups.sql).

import { CALL_CHOICE_LABELS, CALL_KIND_LABELS, type CallChoice, type CallKind } from './calls';

export type FollowTeam = 'coordinator' | 'crm' | 'counsellor';
export const FOLLOW_TEAMS: readonly FollowTeam[] = ['coordinator', 'crm', 'counsellor'];
export const FOLLOW_TEAM_LABELS: Record<FollowTeam, string> = {
  coordinator: 'Coordinators',
  crm: 'CRM',
  counsellor: 'Counsellors',
};
/** One person's role, under their name. */
export const FOLLOW_ROLE_LABELS: Record<FollowTeam, string> = {
  coordinator: 'Coordinator',
  crm: 'CRM',
  counsellor: 'Counsellor',
};
export function isFollowTeam(v: unknown): v is FollowTeam {
  return typeof v === 'string' && (FOLLOW_TEAMS as readonly string[]).includes(v);
}

/** A call (the coordinators' and the CRM's kinds), or a counsellor's slot that is not marked done yet. */
export type FollowKind = CallKind | 'presentation' | 'session';

export interface FollowTask {
  id: string;
  team: FollowTeam;
  kind: FollowKind;
  session_no: number | null;
  /** Empty = nobody is assigned yet. */
  owner_id: string | null;
  owner_name: string | null;
  /** The client's name; empty when the number never registered. */
  client_name: string | null;
  /** The last 4 digits of the client's number. Never the whole number (owner, 2026-12-03). */
  phone_end: string | null;
  /** The purchase behind the task: the assessment purchase, or the Package purchase (see followJourneyKind). */
  purchase_id: string | null;
  /** A call's due time; a slot's end. */
  due_at: string;
  /** A counsellor's slot in words ("Thu, 3 Dec 2026, 10:00–10:30 am"). */
  slot: string | null;
  calls_made: number;
  last_call_at: string | null;
  last_call_choice: string | null;
}

export interface FollowStaff {
  id: string;
  full_name: string;
  team: FollowTeam;
}

/**
 * Which journey a task opens (owner, 2026-12-03): a coordinator's call or a report presentation → the assessment
 * purchase journey; a CRM call or a package session → the package journey.
 */
export function followJourneyKind(t: Pick<FollowTask, 'team' | 'kind'>): 'assessment' | 'package' {
  if (t.team === 'crm' || t.kind === 'session') return 'package';
  return 'assessment';
}

export const FOLLOW_JOURNEY_TITLES: Record<'assessment' | 'package', string> = {
  assessment: 'Assessment journey',
  package: 'Package journey',
};

/** The client's name, or "Not registered yet". */
export function followClientName(t: Pick<FollowTask, 'client_name'>): string {
  return t.client_name ?? 'Not registered yet';
}

/** "Mobile ending 4521", or null when the number is not known. */
export function followPhoneEnd(t: Pick<FollowTask, 'phone_end'>): string | null {
  return t.phone_end ? `Mobile ending ${t.phone_end}` : null;
}

/** "Payment call" · "Welcome call" · "Reminder call · Session 3" · "Report presentation" · "Session 3". */
export function followKindLabel(t: Pick<FollowTask, 'kind' | 'session_no' | 'team'>): string {
  if (t.kind === 'presentation') return 'Report presentation';
  if (t.kind === 'session') return t.session_no ? `Session ${t.session_no}` : 'Session';
  const label = CALL_KIND_LABELS[t.kind] ?? 'Call';
  // The Welcome call is always about Session 1: no need to say so.
  return t.team === 'crm' && t.session_no && t.kind !== 'welcome' ? `${label} · Session ${t.session_no}` : label;
}

// --- India time and working time ------------------------------------------------------------------------------------

const IST_MS = 330 * 60 * 1000;
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** One working day = 9 working hours (Mon–Sat 9:00–18:00 India time, Sunday off: the rule of add_working_hours). */
export const WORKING_DAY_MINUTES = 9 * 60;

function istDay(at: Date): string {
  return new Date(at.getTime() + IST_MS).toISOString().slice(0, 10);
}

/**
 * Working minutes between two moments (Mon–Sat 9:00–18:00 India time, Sunday off). A task due on Saturday 5:50 pm and
 * looked at on Monday 9:10 am is 20 working minutes late, not 39 hours.
 */
export function workingMinutesBetween(from: Date, to: Date): number {
  const start = from.getTime() + IST_MS; // India wall clock, read with the UTC getters
  const end = to.getTime() + IST_MS;
  if (!(end > start)) return 0;
  const first = new Date(start);
  let day0 = Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate());
  let total = 0;
  for (; day0 < end; day0 += DAY_MS) {
    if (new Date(day0).getUTCDay() === 0) continue;
    const a = Math.max(day0 + 9 * HOUR_MS, start);
    const b = Math.min(day0 + 18 * HOUR_MS, end);
    if (b > a) total += b - a;
  }
  return Math.floor(total / 60000);
}

export type FollowStatus = 'late' | 'today' | 'upcoming';

/** late = the due time has passed (the same rule as My tasks) · today = due later today · upcoming = a later day. */
export function followStatus(dueAt: string, now: Date): FollowStatus {
  const due = new Date(dueAt);
  if (due.getTime() < now.getTime()) return 'late';
  return istDay(due) === istDay(now) ? 'today' : 'upcoming';
}

/** How late, in working minutes (0 for a task that is not late). */
export function lateMinutes(dueAt: string, now: Date): number {
  return workingMinutesBetween(new Date(dueAt), now);
}

/** 1 = under 2 working hours · 2 = within one working day · 3 = one working day or more. */
export type LateLevel = 1 | 2 | 3;
export function lateLevel(minutes: number): LateLevel {
  if (minutes >= WORKING_DAY_MINUTES) return 3;
  return minutes >= 120 ? 2 : 1;
}

/** "Just late" · "25 min late" · "3 h late" · "1 working day late" · "2 working days late". */
export function lateText(minutes: number): string {
  if (minutes < 1) return 'Just late';
  if (minutes < 60) return `${minutes} min late`;
  if (minutes < WORKING_DAY_MINUTES) return `${Math.floor(minutes / 60)} h late`;
  const days = Math.floor(minutes / WORKING_DAY_MINUTES);
  return `${days} working ${days === 1 ? 'day' : 'days'} late`;
}

/** The same without "late", for the "Longest late" tile: "25 min" · "3 h" · "2 working days". */
export function lateSpan(minutes: number): string {
  return minutes < 1 ? 'Just now' : lateText(minutes).replace(/ late$/, '');
}

/** The same as a big number and its unit, for the "Longest late" tile: 25 + "min" · 3 + "h" · 2 + "working days". */
export function lateSpanParts(minutes: number): { value: string; unit: string } {
  if (minutes < 1) return { value: 'Just now', unit: '' };
  if (minutes < 60) return { value: String(minutes), unit: 'min' };
  if (minutes < WORKING_DAY_MINUTES) return { value: String(Math.floor(minutes / 60)), unit: 'h' };
  const days = Math.floor(minutes / WORKING_DAY_MINUTES);
  return { value: String(days), unit: days === 1 ? 'working day' : 'working days' };
}

/** "No call made yet" · "2 calls made · last: Not picked / Call later, 2 Dec, 4:10 pm"; a slot: its time in words. */
export function followContext(t: FollowTask): string {
  if (t.kind === 'presentation' || t.kind === 'session') return `${t.slot ?? 'Slot'} · not marked done`;
  if (t.calls_made < 1) return 'No call made yet';
  const made = `${t.calls_made} ${t.calls_made === 1 ? 'call' : 'calls'} made`;
  if (!t.last_call_at) return made;
  const at = new Date(t.last_call_at);
  const when = `${at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}, ${at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })}`;
  const choice = CALL_CHOICE_LABELS[t.last_call_choice as CallChoice];
  return `${made} · last: ${choice ? `${choice}, ` : ''}${when}`;
}

// --- The summary: who has what --------------------------------------------------------------------------------------

/** The key of "nobody is assigned yet" in a team. */
export function unassignedKey(team: FollowTeam): string {
  return `none-${team}`;
}

export interface FollowRow extends FollowTask {
  status: FollowStatus;
  late_minutes: number;
}

export interface FollowPerson {
  /** The staff member's id, or unassignedKey(team). */
  key: string;
  name: string;
  team: FollowTeam;
  assigned: boolean;
  late: number;
  today: number;
  upcoming: number;
  /** Working minutes of their longest late task (0 = none late). */
  worst_minutes: number;
  /** Late first (longest late first), then by due time. */
  rows: FollowRow[];
}

export interface FollowTotals {
  late: number;
  today: number;
  upcoming: number;
  /** People (assigned) with at least one late task, of how many. */
  people_late: number;
  people: number;
  /** The longest late task of all, or null when nothing is late. */
  worst: FollowRow | null;
}

function byUrgency(a: FollowRow, b: FollowRow): number {
  const rank = { late: 0, today: 1, upcoming: 2 } as const;
  if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
  return new Date(a.due_at).getTime() - new Date(b.due_at).getTime() || a.id.localeCompare(b.id);
}

/**
 * Every active coordinator, CRM and counsellor with their open tasks (also the ones with none: "On time"), plus one
 * "Not assigned yet" entry per team that has tasks without an owner. People with the most late tasks come first.
 */
export function followPeople(tasks: FollowTask[], staff: FollowStaff[], now: Date): FollowPerson[] {
  const people = new Map<string, FollowPerson>();
  const person = (key: string, name: string, team: FollowTeam, assigned: boolean): FollowPerson => {
    let p = people.get(key);
    if (!p) {
      p = { key, name, team, assigned, late: 0, today: 0, upcoming: 0, worst_minutes: 0, rows: [] };
      people.set(key, p);
    }
    return p;
  };
  for (const s of staff) person(s.id, s.full_name, s.team, true);
  for (const t of tasks) {
    const status = followStatus(t.due_at, now);
    const row: FollowRow = { ...t, status, late_minutes: status === 'late' ? lateMinutes(t.due_at, now) : 0 };
    // An owner who is not in the active list (made inactive since) still shows, with their name from the task.
    const p = t.owner_id
      ? person(t.owner_id, t.owner_name ?? 'Staff member', t.team, true)
      : person(unassignedKey(t.team), 'Not assigned yet', t.team, false);
    p.rows.push(row);
    p[status] += 1;
    if (status === 'late') p.worst_minutes = Math.max(p.worst_minutes, row.late_minutes);
  }
  for (const p of people.values()) p.rows.sort(byUrgency);
  return [...people.values()].sort(
    (a, b) => b.late - a.late || b.worst_minutes - a.worst_minutes || b.today - a.today || a.name.localeCompare(b.name)
  );
}

export function followTotals(people: FollowPerson[]): FollowTotals {
  const rows = people.flatMap((p) => p.rows);
  const assigned = people.filter((p) => p.assigned);
  const late = rows.filter((r) => r.status === 'late');
  return {
    late: late.length,
    today: rows.filter((r) => r.status === 'today').length,
    upcoming: rows.filter((r) => r.status === 'upcoming').length,
    people_late: assigned.filter((p) => p.late > 0).length,
    people: assigned.length,
    worst: late.reduce<FollowRow | null>((w, r) => (!w || r.late_minutes > w.late_minutes || (r.late_minutes === w.late_minutes && r.due_at < w.due_at) ? r : w), null),
  };
}

// --- The page's filters ---------------------------------------------------------------------------------------------

export type FollowShow = 'late' | 'today' | 'upcoming' | 'all';
export const FOLLOW_SHOWS: readonly FollowShow[] = ['late', 'today', 'upcoming', 'all'];
export const FOLLOW_SHOW_LABELS: Record<FollowShow, string> = {
  late: 'Late',
  today: 'Due today',
  upcoming: 'Upcoming',
  all: 'All open',
};
export function isFollowShow(v: unknown): v is FollowShow {
  return typeof v === 'string' && (FOLLOW_SHOWS as readonly string[]).includes(v);
}

/**
 * The Team follow-ups address for a team, a list, a person and an open task's journey (the defaults, all team · late ·
 * everyone · nothing open, are left out).
 */
export function followUpsHref(f: { team?: FollowTeam | ''; show?: FollowShow; person?: string; open?: string }): string {
  const q = new URLSearchParams();
  if (f.team) q.set('team', f.team);
  if (f.show && f.show !== 'late') q.set('show', f.show);
  if (f.person) q.set('person', f.person);
  if (f.open) q.set('open', f.open);
  return q.size ? `/follow-ups?${q}` : '/follow-ups';
}

/** "RM" for "Reetu Mehta". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '')).toUpperCase();
}
