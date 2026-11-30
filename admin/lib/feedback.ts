// Session feedback (owner, 2026-11-30): the words and small rules the screens show. No database access; the database
// keeps one feedback per session and checks every rule again (migration 20261130000000_session_feedback.sql).
//
// After a session is marked done, the CRM takes the client's feedback in the next CRM call (Session booking call or
// Instalment call; after the last session, the Final feedback call): "Talked to client" needs the "Session N feedback"
// form, a rating 1–5 and at least 20 characters. The next session cannot be booked before it. Never editable.

import type { CallKind } from './calls';

export const FEEDBACK_MIN = 20;
export const FEEDBACK_MAX = 2000;
export const FEEDBACK_RATINGS = [1, 2, 3, 4, 5] as const;

/** "What did the client say about Session 3?" */
export function feedbackHint(sessionNo: number): string {
  return `What did the client say about Session ${sessionNo}?`;
}

/** "Save the Session 1 feedback first." (the same words as the database). */
export function feedbackFirstMessage(sessionNo: number): string {
  return `Save the Session ${sessionNo} feedback first.`;
}

/** One saved feedback, as the screens show it. */
export interface SessionFeedback {
  session_id: string;
  session_no: number;
  rating: number;
  feedback: string;
  recorded_at: string;
  recorded_by_name: string | null;
}

/** What the CRM panel knows about a done session: notes exist (never their text) and the feedback, or pending. */
export interface SessionMarks {
  session_id: string;
  session_no: number;
  has_notes: boolean;
  feedback: SessionFeedback | null;
}

/**
 * The session whose feedback a call takes: the one before for a Session booking or Instalment call, the last one for
 * the Final feedback call. Welcome and Reminder calls (and every coordinator call) take none.
 */
export function feedbackSessionOf(kind: CallKind, sessionNo: number): number | null {
  if (kind === 'final_feedback') return sessionNo;
  if (kind === 'session_booking' || kind === 'instalment') return sessionNo > 1 ? sessionNo - 1 : null;
  return null;
}

/** How many characters count (spaces at both ends do not). */
export function feedbackLength(text: string): number {
  return text.trim().length;
}

/** Checks the feedback form. The database checks again. */
export function checkFeedback(rating: unknown, text: unknown): { ok: true; rating: number; feedback: string } | { ok: false; error: string } {
  const r = typeof rating === 'number' ? rating : Number.NaN;
  if (!Number.isInteger(r) || r < 1 || r > 5) return { ok: false, error: 'Choose a rating from 1 to 5.' };
  const feedback = typeof text === 'string' ? text.trim() : '';
  if (feedback.length < FEEDBACK_MIN) return { ok: false, error: `Write at least ${FEEDBACK_MIN} characters of feedback.` };
  if (feedback.length > FEEDBACK_MAX) return { ok: false, error: `The feedback is too long (${FEEDBACK_MAX.toLocaleString('en-IN')} characters at most).` };
  return { ok: true, rating: r, feedback };
}

/** "★4" (shown next to "Feedback ✓"). */
export function ratingText(rating: number): string {
  return `★${rating}`;
}

/** Under a done session in the package journey: "Session notes ✓ · Feedback ✓ ★4" / "… · Feedback pending". */
export function marksText(m: Pick<SessionMarks, 'has_notes' | 'feedback'> | null): string {
  const notes = m?.has_notes ? 'Session notes ✓' : 'Session notes –';
  return `${notes} · ${m?.feedback ? `Feedback ✓ ${ratingText(m.feedback.rating)}` : 'Feedback pending'}`;
}

// Messages of the database that are written for staff and shown as they are.
export const FEEDBACK_DB_MESSAGES = [
  'Only CRM and super admins can save session feedback.',
  "Only this client's CRM can save their session feedback.",
  'Feedback can be saved after the session is marked done.',
  'The feedback for this session is already saved.',
  'Choose a rating from 1 to 5.',
  'Write at least 20 characters of feedback.',
  'The feedback is too long (2,000 characters at most).',
  'This session was not found.',
];
export const FEEDBACK_FIRST_PATTERN = /Save the Session \d+ feedback first\./;
