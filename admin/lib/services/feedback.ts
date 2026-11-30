import 'server-only';
import { createClient } from '../supabase/server';
import { createAdminClient } from '../supabase/admin';
import { requireStaff } from '../auth';
import { callKind } from '../calls';
import { isCrm } from '../roles';
import { FEEDBACK_DB_MESSAGES, checkFeedback, feedbackSessionOf, type SessionFeedback, type SessionMarks } from '../feedback';

// Session feedback (owner, 2026-11-30). The client's CRM (own clients) and super admins save it; the DATABASE decides
// who reads it: super admins, the client's CRM, and the counsellor who took that session. Every read here uses the
// signed-in staff member's own session; the one write goes through session_feedback_save(), which checks every rule
// again (once per session, only after the session is done, rating 1–5, at least 20 characters).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canSaveFeedback(role: string): boolean {
  return role === 'super_admin' || isCrm(role);
}

/**
 * The feedback form a call needs before "Talked to client": the done session it follows that has no feedback yet
 * (Session booking / Instalment call: the session before; Final feedback call: the last one). Null when none is needed.
 */
export async function feedbackNeedOfCall(callId: string): Promise<{ sessionId: string; sessionNo: number } | null> {
  const { profile } = await requireStaff();
  if (!canSaveFeedback(profile.role) || !UUID.test(callId)) return null;
  const db = await createClient();
  const { data: call } = await db.from('calls').select('kind, session_no, purchase_id, status').eq('id', callId).maybeSingle();
  if (!call || call.status !== 'open') return null;
  const sessionNo = feedbackSessionOf(callKind(call.kind as string), Number(call.session_no ?? 0));
  if (sessionNo === null) return null;
  const { data: session } = await db
    .from('package_sessions')
    .select('id, status')
    .eq('package_purchase_id', call.purchase_id as string)
    .eq('session_no', sessionNo)
    .maybeSingle();
  if (!session || session.status !== 'done') return null;
  const { data: saved } = await db.from('session_feedback').select('session_id').eq('session_id', session.id as string).maybeSingle();
  return saved ? null : { sessionId: session.id as string, sessionNo };
}

/** Saves "Session N feedback" on its own (from Book session). */
export async function saveSessionFeedback(sessionId: string, rating: number, text: string): Promise<{ success: boolean; error?: string }> {
  const { profile } = await requireStaff();
  if (!canSaveFeedback(profile.role)) return { success: false, error: FEEDBACK_DB_MESSAGES[0] };
  if (!UUID.test(sessionId)) return { success: false, error: 'This session was not found.' };
  const checked = checkFeedback(rating, text);
  if (!checked.ok) return { success: false, error: checked.error };
  // The staff member must see the session (a CRM: their own client's) before anything is written.
  const db = await createClient();
  const { data: visible } = await db.from('package_sessions').select('id').eq('id', sessionId).maybeSingle();
  if (!visible) return { success: false, error: 'This session was not found.' };
  const { error } = await createAdminClient().rpc('session_feedback_save', { p_session: sessionId, p_rating: checked.rating, p_feedback: checked.feedback, p_by: profile.id });
  if (error) {
    const known = FEEDBACK_DB_MESSAGES.find((m) => error.message.includes(m));
    if (!known) console.error('session_feedback_save failed:', error.message);
    return { success: false, error: known ?? 'The feedback could not be saved. Please try again.' };
  }
  return { success: true };
}

interface MarksRow {
  session_id: string;
  session_no: number;
  has_notes: boolean;
  rating: number | null;
  feedback: string | null;
  recorded_at: string | null;
  recorded_by_name: string | null;
}

/**
 * For the CRM panel: per done session of one package, whether session notes exist (never their text) and the
 * feedback, or null while it is pending. crm_package_feedback() answers a CRM only for their own clients' packages.
 */
export async function packageMarks(packageId: string): Promise<SessionMarks[]> {
  const { profile } = await requireStaff();
  if (!canSaveFeedback(profile.role) || !UUID.test(packageId)) return [];
  const db = await createClient();
  const { data, error } = await db.rpc('crm_package_feedback', { p_package: packageId });
  // Before the migration 20261130000000 the function does not exist: nothing to show.
  if (error) return [];
  return ((data ?? []) as MarksRow[]).map((r) => ({
    session_id: r.session_id,
    session_no: r.session_no,
    has_notes: r.has_notes,
    feedback:
      r.rating !== null && r.feedback !== null && r.recorded_at !== null
        ? { session_id: r.session_id, session_no: r.session_no, rating: r.rating, feedback: r.feedback, recorded_at: r.recorded_at, recorded_by_name: r.recorded_by_name }
        : null,
  }));
}

/** For the CRM dashboard: the packages with a done session whose feedback is missing → that (earliest) session. */
export async function feedbackPendingPackages(): Promise<Map<string, number>> {
  const { profile } = await requireStaff();
  if (!canSaveFeedback(profile.role)) return new Map();
  const db = await createClient();
  const { data, error } = await db.rpc('crm_feedback_pending');
  if (error) return new Map();
  return new Map(((data ?? []) as { package_id: string; session_no: number }[]).map((r) => [r.package_id, r.session_no]));
}

/**
 * For My sessions: the feedback of these sessions that this staff member may read (RLS: a counsellor only the feedback
 * of sessions they took; a super admin all), by session.
 */
export async function feedbackOfSessions(sessionIds: string[]): Promise<Map<string, SessionFeedback>> {
  const out = new Map<string, SessionFeedback>();
  const { profile } = await requireStaff();
  const ids = [...new Set(sessionIds.filter((id) => UUID.test(id)))];
  if (!(profile.role === 'counsellor' || profile.role === 'super_admin') || ids.length === 0) return out;
  const db = await createClient();
  const { data, error } = await db.from('session_feedback').select('session_id, session_no, rating, feedback, recorded_at, recorded_by_name').in('session_id', ids);
  if (error) return out;
  for (const f of (data ?? []) as SessionFeedback[]) out.set(f.session_id, f);
  return out;
}
