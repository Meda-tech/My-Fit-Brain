import { describe, expect, it } from 'vitest';
import {
  FEEDBACK_FIRST_PATTERN,
  FEEDBACK_MAX,
  FEEDBACK_MIN,
  checkFeedback,
  feedbackFirstMessage,
  feedbackHint,
  feedbackLength,
  feedbackSessionOf,
  marksText,
  ratingText,
  type SessionMarks,
} from '../lib/feedback';
import { CALL_KIND_LABELS, CALL_OUTCOME_LABELS, callChoices, crmTaskContext, isCrmCallKind, needsFollowUp } from '../lib/calls';
import { buildPackageJourney, type PackageSession } from '../lib/sessions';

// Session feedback (owner, 2026-11-30).

describe('the feedback form', () => {
  it('needs a rating from 1 to 5', () => {
    expect(checkFeedback(null, 'The client felt heard and wants to continue.')).toEqual({ ok: false, error: 'Choose a rating from 1 to 5.' });
    for (const bad of [0, 6, 2.5, Number.NaN, '4']) expect(checkFeedback(bad, 'The client felt heard and wants to continue.').ok).toBe(false);
    for (const good of [1, 2, 3, 4, 5]) expect(checkFeedback(good, 'The client felt heard and wants to continue.').ok).toBe(true);
  });

  it('needs at least 20 characters (spaces at the ends do not count), at most 2,000', () => {
    expect(FEEDBACK_MIN).toBe(20);
    expect(FEEDBACK_MAX).toBe(2000);
    expect(checkFeedback(4, 'Too short, 19 chars')).toEqual({ ok: false, error: 'Write at least 20 characters of feedback.' });
    expect(checkFeedback(4, `   ${'a'.repeat(19)}   `).ok).toBe(false);
    expect(checkFeedback(4, ' '.repeat(40)).ok).toBe(false);
    expect(checkFeedback(4, `  ${'a'.repeat(20)}  `)).toEqual({ ok: true, rating: 4, feedback: 'a'.repeat(20) });
    expect(checkFeedback(4, 'a'.repeat(2001))).toEqual({ ok: false, error: 'The feedback is too long (2,000 characters at most).' });
  });

  it('the live count ignores spaces at the ends; the hint names the session', () => {
    expect(feedbackLength('  hello  ')).toBe(5);
    expect(feedbackHint(3)).toBe('What did the client say about Session 3?');
  });

  it('the "feedback first" message is the one the database sends', () => {
    expect(feedbackFirstMessage(2)).toBe('Save the Session 2 feedback first.');
    expect(FEEDBACK_FIRST_PATTERN.test('ERROR: Save the Session 12 feedback first.')).toBe(true);
  });
});

describe('which call takes which feedback', () => {
  it('a Session booking or Instalment call takes the feedback of the session before; the Final feedback call of the last one', () => {
    expect(feedbackSessionOf('session_booking', 2)).toBe(1);
    expect(feedbackSessionOf('instalment', 4)).toBe(3);
    expect(feedbackSessionOf('final_feedback', 8)).toBe(8);
  });

  it('Welcome and Reminder calls, and every coordinator call, never ask for feedback', () => {
    for (const kind of ['welcome', 'reminder', 'payment', 'assessment', 'booking', 'package', 'pending_payment'] as const) {
      expect(feedbackSessionOf(kind, 3)).toBeNull();
    }
  });
});

describe('the Final feedback call', () => {
  it('is a CRM call with its name: Talked to client · Not picked / Call later, no Not interested', () => {
    expect(isCrmCallKind('final_feedback')).toBe(true);
    expect(CALL_KIND_LABELS.final_feedback).toBe('Final feedback call');
    expect(callChoices('final_feedback')).toEqual(['talked', 'not_picked']);
    expect(CALL_OUTCOME_LABELS.feedback_received).toBe('Feedback received');
  });

  it('Talked to client closes it (no follow-up); Not picked keeps it open with a follow-up', () => {
    expect(needsFollowUp('talked', 'final_feedback')).toBe(false);
    expect(needsFollowUp('not_picked', 'final_feedback')).toBe(true);
    // The calls that take feedback in between still need a follow-up on Talked to client.
    expect(needsFollowUp('talked', 'session_booking')).toBe(true);
    expect(needsFollowUp('talked', 'instalment')).toBe(true);
  });

  it('its line in My tasks', () => {
    expect(
      crmTaskContext({ kind: 'final_feedback', session_no: 8, paid_paise: 3_150_000, total_paise: 3_150_000, needed_paise: 0, slot: null, counsellor_name: null, last_done_at: null })
    ).toBe('All 8 sessions done · take the Session 8 feedback');
  });
});

describe('the package journey shows notes and feedback under each done session', () => {
  const NOW = new Date('2026-11-30T10:00:00+05:30');
  const done = (no: number): PackageSession => ({
    id: `s${no}`,
    session_no: no,
    counsellor_id: 'c',
    counsellor_name: 'Test Counsellor',
    on_date: `2026-11-0${no}`,
    start_time: '10:00:00',
    end_time: '10:30:00',
    status: 'done',
    booked_at: `2026-11-0${no}T08:00:00+05:30`,
    booked_by_name: 'Test CRM',
    done_at: `2026-11-0${no}T10:40:00+05:30`,
    done_by_name: 'Test Counsellor',
    moves: [],
  });
  const marks: SessionMarks[] = [
    {
      session_id: 's1',
      session_no: 1,
      has_notes: true,
      feedback: { session_id: 's1', session_no: 1, rating: 4, feedback: 'The client felt heard and wants to continue.', recorded_at: '2026-11-02T11:00:00+05:30', recorded_by_name: 'Test CRM' },
    },
    { session_id: 's2', session_no: 2, has_notes: true, feedback: null },
  ];

  it('"Session notes ✓ · Feedback ✓ ★4" and "Feedback pending"', () => {
    expect(ratingText(4)).toBe('★4');
    expect(marksText(marks[0])).toBe('Session notes ✓ · Feedback ✓ ★4');
    expect(marksText(marks[1])).toBe('Session notes ✓ · Feedback pending');
    expect(marksText(null)).toBe('Session notes – · Feedback pending');
  });

  it('a done session carries its marks; the feedback text is a line under it; a session not done has none', () => {
    const t = buildPackageJourney(
      { sessionsTotal: 8, totalPaise: 3_150_000, paidPaise: 3_150_000, milestones: [], sessions: [done(1), done(2)], payments: [], marks },
      NOW
    );
    expect(t[0]).toMatchObject({ status: 'done', statusNote: 'Session notes ✓ · Feedback ✓ ★4', feedbackPending: false });
    expect(t[0].items.at(-1)).toMatchObject({ title: 'Session 1 feedback ★4', note: 'The client felt heard and wants to continue.', by: 'Test CRM' });
    expect(t[1]).toMatchObject({ status: 'done', statusNote: 'Session notes ✓ · Feedback pending', feedbackPending: true });
    expect(t[1].items.some((i) => i.title.includes('feedback'))).toBe(false);
    expect(t[2]).toMatchObject({ status: 'upcoming', feedbackPending: false });
    expect(t[2].statusNote).toBe('Ready to book');
  });
});
