import { describe, expect, it } from 'vitest';
import { buildPackageJourney, sessionDays, sessionRequiredPaise, type PackageSession } from '../lib/sessions';
import type { PackagePayment } from '../lib/package';

const MILESTONES = [
  { session: 1, paid_paise: 1_000_000 },
  { session: 2, paid_paise: 1_500_000 },
  { session: 3, paid_paise: 2_500_000 },
  { session: 4, paid_paise: 3_150_000 },
];
const TOTAL = 3_150_000;
const NOW = new Date('2026-11-28T10:00:00+05:30');

const session = (no: number, over: Partial<PackageSession> = {}): PackageSession => ({
  id: `s${no}`,
  session_no: no,
  counsellor_id: 'c1',
  counsellor_name: 'Test Counsellor',
  on_date: '2026-12-03',
  start_time: '10:00:00',
  end_time: '10:30:00',
  status: 'booked',
  booked_at: '2026-11-27T12:00:00+05:30',
  booked_by_name: 'Test CRM',
  done_at: null,
  done_by_name: null,
  moves: [],
  ...over,
});
const done = (no: number, date: string, doneAt: string): PackageSession =>
  session(no, { on_date: date, status: 'done', booked_at: `${date}T08:00:00+05:30`, done_at: doneAt, done_by_name: 'Test Counsellor' });

const payment = (id: string, rupees: number, paidAt: string, over: Partial<PackagePayment> = {}): PackagePayment => ({
  id,
  amount_paise: rupees * 100,
  paid_at: paidAt,
  provider: 'offline',
  method: 'upi',
  reference: `UTR-${id}`,
  proof_url: null,
  recorded_by_name: 'Test Coordinator',
  accounts_check: 'pending',
  refund_needed: false,
  after_handover: false,
  ...over,
});

const journey = (paidPaise: number, sessions: PackageSession[] = [], payments: PackagePayment[] = []) =>
  buildPackageJourney({ sessionsTotal: 8, totalPaise: TOTAL, paidPaise, milestones: MILESTONES, sessions, payments }, NOW);

describe('sessionRequiredPaise (the same cases as the database test)', () => {
  it('₹10,000 / 1 · ₹15,000 / 2 · ₹25,000 / 3 · ₹31,500 / 4 · full for 5–8', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => sessionRequiredPaise(MILESTONES, n, TOTAL))).toEqual([
      1_000_000, 1_500_000, 2_500_000, 3_150_000, 3_150_000, 3_150_000, 3_150_000, 3_150_000,
    ]);
  });
  it('a session without its own milestone uses the nearest earlier one; after the last milestone the full amount', () => {
    const some = [
      { session: 1, paid_paise: 1_000_000 },
      { session: 3, paid_paise: 2_500_000 },
    ];
    expect(sessionRequiredPaise(some, 2, TOTAL)).toBe(1_000_000);
    expect(sessionRequiredPaise(some, 4, TOTAL)).toBe(TOTAL);
    expect(sessionRequiredPaise([], 1, TOTAL)).toBe(TOTAL);
  });
  it('a milestone is never more than the package amount', () => {
    expect(sessionRequiredPaise(MILESTONES, 4, 2_000_000)).toBe(2_000_000);
  });
});

describe('buildPackageJourney', () => {
  it('₹10,000 paid, nothing booked: Session 1 ready to book, the rest locked with the amount needed', () => {
    const t = journey(1_000_000);
    expect(t).toHaveLength(8);
    expect(t[0]).toMatchObject({ title: 'Session 1', status: 'upcoming', statusNote: 'Ready to book', canBook: true, neededPaise: 0 });
    expect(t[1]).toMatchObject({ status: 'locked', statusNote: '₹5,000 needed', canBook: false });
    expect(t[2]).toMatchObject({ status: 'locked', statusNote: '₹15,000 needed' });
    expect(t.slice(3).every((x) => x.status === 'locked' && x.statusNote === '₹21,500 needed')).toBe(true);
  });

  it('₹20,000 paid: Sessions 1–2 unlocked, only Session 1 can be booked now', () => {
    const t = journey(2_000_000);
    expect(t[0].canBook).toBe(true);
    expect(t[1]).toMatchObject({ status: 'upcoming', canBook: false });
    expect(t[1].statusNote).toBeUndefined();
    expect(t[2]).toMatchObject({ status: 'locked', statusNote: '₹5,000 needed' });
  });

  it('paid in full: every session unlocked', () => {
    expect(journey(TOTAL).every((x) => x.status === 'upcoming')).toBe(true);
  });

  it('a booked session is open with its slot as Planned; the next one waits for it', () => {
    const t = journey(TOTAL, [session(1)]);
    expect(t[0]).toMatchObject({ status: 'open', who: 'Test Counsellor', plannedLabel: 'Thu, 3 Dec 2026, 10:00–10:30 am', late: false, canBook: false });
    expect(t[0].planned).toBe('2026-12-03T04:30:00.000Z');
    expect(t[0].items.map((i) => i.title)).toEqual(['Session booked']);
    expect(t[0].items[0]).toMatchObject({ detail: 'Test Counsellor, Thu, 3 Dec 2026, 10:00–10:30 am', by: 'Test CRM' });
    expect(t[1]).toMatchObject({ status: 'upcoming', canBook: false });
  });

  it('booked, the slot is over and not marked done: late', () => {
    const t = journey(TOTAL, [session(1, { on_date: '2026-11-27' })]);
    expect(t[0]).toMatchObject({ status: 'open', late: true });
  });

  it('Session 1 done: Actual is the done time; Session 2 is locked at ₹10,000, ready to book at ₹15,000', () => {
    const s1 = done(1, '2026-11-21', '2026-11-21T11:00:00+05:30');
    expect(journey(1_000_000, [s1])[0]).toMatchObject({ status: 'done', actual: '2026-11-21T11:00:00+05:30', late: false });
    expect(journey(1_000_000, [s1])[1]).toMatchObject({ status: 'locked', statusNote: '₹5,000 needed', canBook: false });
    expect(journey(1_500_000, [s1])[1]).toMatchObject({ status: 'upcoming', statusNote: 'Ready to book', canBook: true });
  });

  it('a reschedule is kept under its session: first slot, then from → to', () => {
    const moved = session(2, {
      on_date: '2026-12-04',
      start_time: '11:00:00',
      end_time: '11:30:00',
      counsellor_name: 'Other Counsellor',
      moves: [
        {
          moved_at: '2026-11-28T09:00:00+05:30',
          moved_by_name: 'Test Admin',
          from_counsellor_name: 'Test Counsellor',
          from_date: '2026-12-03',
          from_start: '10:00:00',
          from_end: '10:30:00',
          to_counsellor_name: 'Other Counsellor',
          to_date: '2026-12-04',
          to_start: '11:00:00',
          to_end: '11:30:00',
        },
      ],
    });
    const t = journey(TOTAL, [done(1, '2026-11-21', '2026-11-21T11:00:00+05:30'), moved]);
    expect(t[1].plannedLabel).toBe('Fri, 4 Dec 2026, 11:00–11:30 am');
    expect(t[1].items.map((i) => [i.title, i.detail, i.by])).toEqual([
      ['Session booked', 'Test Counsellor, Thu, 3 Dec 2026, 10:00–10:30 am', 'Test CRM'],
      ['Rescheduled', 'Thu, 3 Dec 2026, 10:00–10:30 am → Other Counsellor, Fri, 4 Dec 2026, 11:00–11:30 am', 'Test Admin'],
    ]);
  });

  it('package payments sit under the session that was next when they were paid, in time order', () => {
    const s1 = done(1, '2026-11-21', '2026-11-21T11:00:00+05:30');
    const t = journey(
      1_500_000,
      [s1],
      [
        payment('a', 1_000, '2026-11-18T10:00:00+05:30'),
        payment('b', 9_000, '2026-11-19T10:00:00+05:30'),
        payment('c', 5_000, '2026-11-22T10:00:00+05:30', { recorded_by_name: 'Test CRM', after_handover: true }),
        payment('d', 20_000, '2026-11-23T10:00:00+05:30', { provider: 'razorpay', method: 'upi', recorded_by_name: null, refund_needed: true }),
      ]
    );
    expect(t[0].items.map((i) => i.title)).toEqual(['Package payment ₹1,000', 'Package payment ₹9,000', 'Session booked', 'Session done']);
    expect(t[1].items.map((i) => [i.title, i.by])).toEqual([
      ['Package payment ₹5,000', 'Test CRM'],
      ['Package payment ₹20,000 – refund needed, not counted', null],
    ]);
    expect(t[1].items[0].detail).toBe('UPI · manual payment');
  });

  it('all 8 done: nothing left to book', () => {
    const all = Array.from({ length: 8 }, (_, i) => done(i + 1, `2026-10-0${i + 1}`, `2026-10-0${i + 1}T11:00:00+05:30`));
    const t = journey(TOTAL, all);
    expect(t.every((x) => x.status === 'done' && !x.canBook)).toBe(true);
  });
});

describe('sessionDays', () => {
  it('lists every date of the window in order: the reason, or the free slots by counsellor', () => {
    const days = sessionDays({
      days: [
        { date: '2026-12-02', reason: "Needs 4 days after Saturday's session." },
        { date: '2026-12-03', reason: null },
        { date: '2026-12-06', reason: null },
      ],
      slots: [
        { counsellor_id: 'b', counsellor_name: 'Bina', on_date: '2026-12-03', start_time: '10:00:00', end_time: '10:30:00' },
        { counsellor_id: 'a', counsellor_name: 'Asha', on_date: '2026-12-03', start_time: '11:00:00', end_time: '11:30:00' },
        { counsellor_id: 'a', counsellor_name: 'Asha', on_date: '2026-12-03', start_time: '09:00:00', end_time: '09:30:00' },
      ],
    });
    expect(days.map((d) => d.date)).toEqual(['2026-12-02', '2026-12-03', '2026-12-06']);
    expect(days[0]).toMatchObject({ reason: "Needs 4 days after Saturday's session.", counsellors: [] });
    expect(days[1].counsellors.map((c) => [c.name, c.slots.map((s) => s.start)])).toEqual([
      ['Asha', ['09:00:00', '11:00:00']],
      ['Bina', ['10:00:00']],
    ]);
    // An allowed date with no free slot (a Sunday without custom slots).
    expect(days[2]).toMatchObject({ reason: null, counsellors: [] });
  });
});

// --- My sessions and session notes (CRM sessions step 3) ---
import { SESSION_NOTES_HINT, SESSION_NOTES_MAX, checkSessionNotes, sessionStartsAt, sortNotes, type SessionNote } from '../lib/sessions';

describe('session notes', () => {
  it('the notes are required: empty or only spaces is refused; the text is trimmed', () => {
    expect(checkSessionNotes('')).toEqual({ ok: false, error: 'Write the session notes.' });
    expect(checkSessionNotes('   \n ')).toEqual({ ok: false, error: 'Write the session notes.' });
    expect(checkSessionNotes(undefined)).toEqual({ ok: false, error: 'Write the session notes.' });
    expect(checkSessionNotes('  Talked about sleep.  ')).toEqual({ ok: true, notes: 'Talked about sleep.' });
  });

  it('at most 10,000 characters (the same limit as the database)', () => {
    expect(SESSION_NOTES_MAX).toBe(10000);
    expect(checkSessionNotes('a'.repeat(10000)).ok).toBe(true);
    expect(checkSessionNotes('a'.repeat(10001))).toEqual({ ok: false, error: 'The session notes are too long (10,000 characters at most).' });
  });

  it('the hint in the notes box', () => {
    expect(SESSION_NOTES_HINT).toBe('What was discussed, homework, plan for next time');
  });

  it('notes are listed in date order, then by session number', () => {
    const note = (no: number, date: string): SessionNote => ({
      session_id: `s${no}`,
      client_id: 'c',
      session_no: no,
      session_date: date,
      counsellor_name: 'Test Counsellor',
      notes: `Notes ${no}`,
      written_at: `${date}T12:00:00+05:30`,
      written_by_name: 'Test Counsellor',
    });
    expect(sortNotes([note(3, '2026-12-10'), note(1, '2026-11-21'), note(2, '2026-12-03')]).map((n) => n.session_no)).toEqual([1, 2, 3]);
  });

  it('a session starts at its slot, India time (Session done is possible from then)', () => {
    expect(sessionStartsAt({ on_date: '2026-12-03', start_time: '10:00:00' }).toISOString()).toBe('2026-12-03T04:30:00.000Z');
  });
});
