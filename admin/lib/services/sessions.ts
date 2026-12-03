import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import {
  SESSION_BOOK_FAILED,
  SESSION_MOVE_FAILED,
  checkSessionNotes,
  sortNotes,
  type MySessionRow,
  type PackageCall,
  type PackageSession,
  type SessionMove,
  type SessionNote,
  type SessionOptions,
} from '../sessions';
import { callKind, isCrmCallKind } from '../calls';
import { canViewCrm } from './crm';

// Package sessions (CRM sessions, step 1). The client's CRM books and reschedules for their own clients, super admins
// for anyone. The DATABASE checks every rule (payment milestone, one at a time, this week and next week, one per week,
// 4 full days between sessions, a free counsellor slot) and refuses a double booking.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The sessions of one package, in order, with the counsellors' names and every reschedule. */
export async function packageSessions(packageId: string): Promise<PackageSession[]> {
  const { profile } = await requireStaff();
  if (!canViewCrm(profile.role) || !UUID.test(packageId)) return [];
  // The signed-in staff member's own session: crm_package_sessions() returns rows only for their own clients' packages.
  const db = await createClient();
  const { data, error } = await db.rpc('crm_package_sessions', { p_package: packageId });
  if (error) {
    // Before the migration 20261128000000 the function does not exist: no sessions.
    if (error.code === '42883' || error.code === 'PGRST202') return [];
    throw new Error(`Could not read sessions: ${error.message}`);
  }
  return ((data ?? []) as (Omit<PackageSession, 'moves'> & { moves: unknown })[]).map((s) => ({
    ...s,
    moves: Array.isArray(s.moves) ? (s.moves as SessionMove[]) : [],
  }));
}

/**
 * The CRM calls of one package (Welcome, Reminder, Session booking, Instalment) with their history. Read with the
 * signed-in staff member's own session: a CRM reads only the calls of their own clients' packages (RLS).
 */
export async function packageCalls(packageId: string): Promise<PackageCall[]> {
  const { profile } = await requireStaff();
  if (!canViewCrm(profile.role) || !UUID.test(packageId)) return [];
  return readPackageCalls(await createClient(), packageId);
}

/**
 * The reads behind packageCalls(). `db` is the staff member's own session (RLS decides), or the service role for Team
 * follow-ups, which first checks that the package is behind one of the PC's own open tasks.
 */
export async function readPackageCalls(db: SupabaseClient, packageId: string): Promise<PackageCall[]> {
  const { data, error } = await db
    .from('calls')
    .select('id, kind, session_no, status, outcome, created_at, due_at, closed_at, call_logs(id, at, entry, choice, note, follow_up_at, event, by_name)')
    .eq('purchase_id', packageId);
  // Before the migration 20261128100000 the column session_no does not exist: no calls.
  if (error) return [];
  type Raw = Omit<PackageCall, 'kind' | 'logs'> & { kind: string; call_logs: PackageCall['logs'] | null };
  return ((data ?? []) as unknown as Raw[])
    .filter((c) => isCrmCallKind(callKind(c.kind)))
    .map(({ call_logs, ...c }) => ({
      ...c,
      kind: callKind(c.kind) as PackageCall['kind'],
      session_no: c.session_no ?? 1,
      logs: [...(call_logs ?? [])].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime()),
    }));
}

/** True when this staff member may work on the package: a super admin, or the client's CRM (asked under RLS). */
async function mayWorkOn(role: string, packageId: string): Promise<boolean> {
  if (role === 'super_admin') return true;
  if (role !== 'crm') return false;
  const db = await createClient();
  const { data } = await db.rpc('crm_package_ids');
  return ((data ?? []) as unknown[]).some((id) => id === packageId);
}

/** What "Book session" (no session) or "Reschedule" (that session) shows: the dates, the reasons and the free slots. */
export async function sessionOptions(packageId: string, sessionId: string | null): Promise<SessionOptions | null> {
  const { profile } = await requireStaff();
  if (!UUID.test(packageId) || (sessionId !== null && !UUID.test(sessionId))) return null;
  if (!(await mayWorkOn(profile.role, packageId))) return null;
  const { data, error } = await createAdminClient().rpc('package_session_options', { p_package: packageId, p_session: sessionId, p_by: profile.id });
  if (error) throw new Error(`Could not read the free slots: ${error.message}`);
  return data as SessionOptions;
}

const NOT_YOUR_CLIENT = "Only this client's CRM can book their sessions.";
// What the database may answer; anything else is logged and shown as a plain "could not".
const KNOWN = [
  'Only CRM and super admins can book sessions.',
  'This package was not found.',
  NOT_YOUR_CLIENT,
  'This package has not started.',
  'This session was not found.',
  'This session is already done.',
  'Choose an active counsellor.',
  'Pick a slot.',
  'Pick a different slot.',
  'This slot is no longer free. Pick another.',
  'This slot has already started. Pick a later one.',
  'This slot was just booked by someone else. Pick another.',
  'This date has passed.',
  'Pick a date in this week or next week.',
];
// Messages that carry a name, a number or an amount.
const KNOWN_PATTERNS = [
  /Session \d+ must be marked done first\./,
  /All \d+ sessions are completed\./,
  /₹[\d,]+ needed to unlock Session \d+\./,
  /Needs 4 days after \w+'s session\./,
  /One session per week: Session \d+ is in this week\./,
  /A session can be moved only inside its own week \([^)]*\)\./,
];
function known(message: string): string | null {
  const plain = KNOWN.find((m) => message.includes(m));
  if (plain) return plain;
  for (const p of KNOWN_PATTERNS) {
    const m = message.match(p);
    if (m) return m[0];
  }
  return null;
}

export interface SessionSlotInput {
  packageId: string;
  /** Reschedule: the booked session to move. */
  sessionId?: string;
  counsellorId: string;
  date: string;
  start: string;
}

function validSlot(input: SessionSlotInput): boolean {
  return UUID.test(input.packageId) && UUID.test(input.counsellorId) && DATE.test(input.date) && TIME.test(input.start);
}

export async function bookSession(input: SessionSlotInput): Promise<{ success: boolean; error?: string }> {
  const { profile } = await requireStaff();
  if (!validSlot(input)) return { success: false, error: 'Pick a slot.' };
  if (!(await mayWorkOn(profile.role, input.packageId))) return { success: false, error: NOT_YOUR_CLIENT };
  const { error } = await createAdminClient().rpc('package_session_book', {
    p_package: input.packageId,
    p_counsellor: input.counsellorId,
    p_date: input.date,
    p_start: input.start,
    p_by: profile.id,
  });
  if (error) {
    const message = known(error.message);
    if (!message) console.error('package_session_book failed:', error.message);
    return { success: false, error: message ?? SESSION_BOOK_FAILED };
  }
  return { success: true };
}

export async function moveSession(input: SessionSlotInput): Promise<{ success: boolean; error?: string }> {
  const { profile } = await requireStaff();
  if (!input.sessionId || !UUID.test(input.sessionId) || !validSlot(input)) return { success: false, error: 'Pick a slot.' };
  if (!(await mayWorkOn(profile.role, input.packageId))) return { success: false, error: NOT_YOUR_CLIENT };
  const { error } = await createAdminClient().rpc('package_session_move', {
    p_session: input.sessionId,
    p_counsellor: input.counsellorId,
    p_date: input.date,
    p_start: input.start,
    p_by: profile.id,
  });
  if (error) {
    const message = known(error.message);
    if (!message) console.error('package_session_move failed:', error.message);
    return { success: false, error: message ?? SESSION_MOVE_FAILED };
  }
  return { success: true };
}

// --- My sessions, Session done and session notes (CRM sessions step 3) ---------------------------------------------
// Counsellors see their own sessions, super admins all. Session notes are read with the signed-in staff member's own
// session, so the DATABASE decides who sees them: the counsellors who have access to that client and super admins;
// never CRM, coordinators or the client.

export function canViewSessions(role: string): boolean {
  return role === 'counsellor' || role === 'super_admin';
}

/** Sessions by time: a counsellor always gets only their own; a super admin all, or one counsellor's. */
export async function listMySessions(counsellorId?: string | null): Promise<MySessionRow[]> {
  const { profile } = await requireStaff();
  if (!canViewSessions(profile.role)) return [];
  const db = await createClient();
  const { data, error } = await db.rpc('my_sessions', { p_counsellor: counsellorId && UUID.test(counsellorId) ? counsellorId : null });
  if (error) {
    // Before the migration 20261129000000 the function does not exist: no sessions.
    if (error.code === '42883' || error.code === 'PGRST202') return [];
    throw new Error(`Could not read sessions: ${error.message}`);
  }
  return (data ?? []) as MySessionRow[];
}

/** The session notes of these clients that this staff member may read (RLS), by client, in date order. */
export async function sessionNotesOf(clientIds: string[]): Promise<Map<string, SessionNote[]>> {
  const out = new Map<string, SessionNote[]>();
  const { profile } = await requireStaff();
  const ids = [...new Set(clientIds.filter((id) => UUID.test(id)))];
  if (!canViewSessions(profile.role) || ids.length === 0) return out;
  const db = await createClient();
  const { data, error } = await db
    .from('session_notes')
    .select('session_id, client_id, session_no, session_date, counsellor_name, notes, written_at, written_by_name')
    .in('client_id', ids);
  // Before the migration 20261129000000 the table does not exist: no notes.
  if (error) return out;
  for (const n of sortNotes((data ?? []) as SessionNote[])) {
    if (!n.client_id) continue;
    out.set(n.client_id, [...(out.get(n.client_id) ?? []), n]);
  }
  return out;
}

const DONE_MESSAGES = [
  'Only the counsellor or a super admin can mark the session done.',
  'This session was not found.',
  'Only the counsellor of this session can mark it done.',
  'This session is already marked done.',
  'It can be marked done from the start of the session.',
  'Write the session notes.',
  'The session notes are too long (10,000 characters at most).',
];

/** "Session done" with its notes (required). The database checks who and when again, saves both and makes the next CRM call. */
export async function markSessionDone(sessionId: string, notes: string): Promise<{ success: boolean; error?: string }> {
  const { profile } = await requireStaff();
  if (!canViewSessions(profile.role)) return { success: false, error: DONE_MESSAGES[0] };
  if (!UUID.test(sessionId)) return { success: false, error: DONE_MESSAGES[1] };
  const checked = checkSessionNotes(notes);
  if (!checked.ok) return { success: false, error: checked.error };
  const { error } = await createAdminClient().rpc('package_session_mark_done', { p_session: sessionId, p_notes: checked.notes, p_by: profile.id });
  if (error) {
    const known = DONE_MESSAGES.find((m) => error.message.includes(m));
    if (!known) console.error('package_session_mark_done failed:', error.message);
    return { success: false, error: known ?? 'It could not be saved. Please try again.' };
  }
  return { success: true };
}
