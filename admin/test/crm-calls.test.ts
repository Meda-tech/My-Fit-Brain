import { describe, expect, it } from 'vitest';
import {
  CALL_CHOICE_LABELS,
  CALL_EVENT_LABELS,
  CALL_KIND_LABELS,
  CALL_OUTCOME_LABELS,
  COORDINATOR_CALL_KINDS,
  CRM_CALL_KINDS,
  callChoices,
  callKind,
  crmTaskContext,
  followUpLimit,
  isCrmCallKind,
  needsFollowUp,
} from '../lib/calls';
import { buildPackageJourney, openPackageCall, type PackageCall, type PackageSession } from '../lib/sessions';

// CRM calls (CRM sessions step 2): Welcome, Reminder, Session booking, Instalment.

describe('CRM call kinds and words', () => {
  it('the stored kind carries the session number; screens use the plain kind', () => {
    expect(callKind('reminder_3')).toBe('reminder');
    expect(callKind('session_booking_12')).toBe('session_booking');
    expect(callKind('instalment_2')).toBe('instalment');
    expect(callKind('welcome')).toBe('welcome');
    // The coordinators' kinds are unchanged, also the one with an underscore.
    expect(callKind('pending_payment')).toBe('pending_payment');
    expect(COORDINATOR_CALL_KINDS.map(callKind)).toEqual([...COORDINATOR_CALL_KINDS]);
  });

  it('every CRM call has its name; none is a coordinator call', () => {
    expect(CRM_CALL_KINDS.map((k) => CALL_KIND_LABELS[k])).toEqual(['Welcome call', 'Reminder call', 'Session booking call', 'Instalment call', 'Final feedback call']);
    expect(CRM_CALL_KINDS.every(isCrmCallKind)).toBe(true);
    expect(COORDINATOR_CALL_KINDS.some((k) => isCrmCallKind(k))).toBe(false);
  });

  it('Mark as call done on a CRM call: Talked to client · Not picked / Call later; no Not interested', () => {
    for (const k of CRM_CALL_KINDS) expect(callChoices(k)).toEqual(['talked', 'not_picked']);
    expect(callChoices('payment')).toEqual(['talked', 'not_picked', 'not_interested']);
    expect(callChoices('package')).toContain('not_interested');
  });

  it('Talked to client closes a Reminder call (no follow-up); every other Talked / Not picked needs a follow-up within 2 working days', () => {
    expect(needsFollowUp('talked', 'reminder')).toBe(false);
    expect(needsFollowUp('not_picked', 'reminder')).toBe(true);
    for (const k of ['welcome', 'session_booking', 'instalment', 'assessment'] as const) {
      expect(needsFollowUp('talked', k)).toBe(true);
      expect(needsFollowUp('not_picked', k)).toBe(true);
      expect(followUpLimit(k).text).toBe('within 2 working days');
    }
    expect(needsFollowUp('talked')).toBe(true);
    expect(CALL_CHOICE_LABELS.confirmed).toBe('Talked to client');
  });

  it('the new history lines and results have words', () => {
    expect(CALL_EVENT_LABELS.session_booked).toBe('Session booked: call closed');
    expect(CALL_EVENT_LABELS.session_done).toBe('Session done: call closed');
    expect(CALL_EVENT_LABELS.session_rescheduled).toBe('Session rescheduled: reminder moved');
    expect(CALL_OUTCOME_LABELS.session_booked).toBe('Closed: session booked');
    expect(CALL_OUTCOME_LABELS.session_done).toBe('Closed: session done');
  });
});

describe('crmTaskContext (the one line of a CRM task)', () => {
  const base = { session_no: 2, paid_paise: 1_000_000, total_paise: 3_150_000, needed_paise: 500_000, slot: null, counsellor_name: null, last_done_at: null };
  it('Welcome call', () => {
    expect(crmTaskContext({ ...base, kind: 'welcome', session_no: 1, needed_paise: 0 })).toBe('Paid ₹10,000 of ₹31,500 · book Session 1');
  });
  it('Reminder call: the session, its slot and counsellor', () => {
    expect(crmTaskContext({ ...base, kind: 'reminder', slot: 'Thu, 3 Dec 2026, 10:00–10:30 am', counsellor_name: 'Test Counsellor' })).toBe(
      'Session 2 · Thu, 3 Dec 2026, 10:00–10:30 am · Test Counsellor'
    );
  });
  it('Session booking call', () => {
    expect(crmTaskContext({ ...base, kind: 'session_booking', needed_paise: 0, last_done_at: '2026-11-28T10:00:00+05:30' })).toBe('Session 1 done 28 Nov · Session 2 is paid');
  });
  it('Instalment call: the amount needed; once it is paid, book it', () => {
    expect(crmTaskContext({ ...base, kind: 'instalment', last_done_at: '2026-11-28T10:00:00+05:30' })).toBe('Session 1 done 28 Nov · ₹5,000 needed for Session 2');
    expect(crmTaskContext({ ...base, kind: 'instalment', needed_paise: 0 })).toBe('Session 2 is paid now: book it');
  });
});

const NOW = new Date('2026-11-28T10:00:00+05:30');
const call = (over: Partial<PackageCall>): PackageCall => ({
  id: 'c1',
  kind: 'welcome',
  session_no: 1,
  status: 'open',
  outcome: null,
  created_at: '2026-11-28T09:00:00+05:30',
  due_at: '2026-11-28T11:00:00+05:30',
  closed_at: null,
  logs: [],
  ...over,
});
const log = (at: string, over: Partial<PackageCall['logs'][number]>): PackageCall['logs'][number] => ({
  id: at,
  at,
  entry: 'event',
  choice: null,
  note: null,
  follow_up_at: null,
  event: null,
  by_name: null,
  ...over,
});

describe('openPackageCall', () => {
  it('the open call, soonest due; late when its due time has passed', () => {
    const open = openPackageCall(
      [
        call({ id: 'closed', status: 'closed', outcome: 'session_booked', closed_at: '2026-11-27T10:00:00+05:30' }),
        call({ id: 'a', due_at: '2026-11-28T09:30:00+05:30', logs: [log('2026-11-28T09:10:00+05:30', { entry: 'call', choice: 'not_picked' })] }),
      ],
      NOW
    );
    expect(open).toMatchObject({ call: { id: 'a' }, shows: true, late: true, priorCalls: 1 });
    expect(openPackageCall([], NOW)).toBeNull();
  });

  it('a Reminder call made for later is not in My tasks yet', () => {
    const open = openPackageCall([call({ kind: 'reminder', created_at: '2026-12-02T16:00:00+05:30', due_at: '2026-12-02T18:00:00+05:30' })], NOW);
    expect(open).toMatchObject({ shows: false, late: false, priorCalls: 0 });
  });
});

describe('the package journey with CRM calls', () => {
  const s1: PackageSession = {
    id: 's1',
    session_no: 1,
    counsellor_id: 'c',
    counsellor_name: 'Test Counsellor',
    on_date: '2026-11-21',
    start_time: '10:00:00',
    end_time: '10:30:00',
    status: 'done',
    booked_at: '2026-11-20T10:00:00+05:30',
    booked_by_name: 'Test CRM',
    done_at: '2026-11-21T10:40:00+05:30',
    done_by_name: 'Test Counsellor',
    moves: [],
  };
  const calls: PackageCall[] = [
    call({
      id: 'w',
      status: 'closed',
      outcome: 'session_booked',
      closed_at: '2026-11-20T10:00:00+05:30',
      logs: [
        log('2026-11-19T12:00:00+05:30', { event: 'created', note: 'Package started' }),
        log('2026-11-19T13:00:00+05:30', { entry: 'call', choice: 'not_picked', note: 'No answer', follow_up_at: '2026-11-19T15:00:00+05:30', by_name: 'Test CRM' }),
        log('2026-11-20T10:00:01+05:30', { event: 'session_booked', note: 'Session 1 booked: Test Counsellor, Sat 21 Nov 2026, 10:00–10:30 am' }),
      ],
    }),
    call({
      id: 'r',
      kind: 'reminder',
      status: 'closed',
      outcome: 'done',
      logs: [
        log('2026-11-20T10:00:02+05:30', { event: 'created', note: 'Session 1: Test Counsellor, Sat 21 Nov 2026, 10:00–10:30 am' }),
        log('2026-11-20T16:30:00+05:30', { entry: 'call', choice: 'confirmed', by_name: 'Test CRM' }),
      ],
    }),
    call({ id: 'i', kind: 'instalment', session_no: 2, logs: [log('2026-11-21T10:40:01+05:30', { event: 'created', note: '₹5,000 needed for Session 2' })] }),
  ];

  it('each call sits under its session, with every call attempt, in time order', () => {
    const t = buildPackageJourney(
      { sessionsTotal: 8, totalPaise: 3_150_000, paidPaise: 1_000_000, milestones: [{ session: 1, paid_paise: 1_000_000 }, { session: 2, paid_paise: 1_500_000 }], sessions: [s1], payments: [], calls },
      NOW
    );
    expect(t[0].items.map((i) => i.title)).toEqual([
      'Welcome call',
      'Welcome call: Not picked / Call later',
      'Session booked',
      'Welcome call closed',
      'Reminder call',
      'Reminder call: Talked to client',
      'Session done',
    ]);
    expect(t[0].items[1]).toMatchObject({ kind: 'call', note: 'No answer', by: 'Test CRM', followUp: '2026-11-19T15:00:00+05:30' });
    expect(t[0].items[3].detail).toBe('Session 1 booked: Test Counsellor, Sat 21 Nov 2026, 10:00–10:30 am');
    expect(t[1].items.map((i) => [i.title, i.detail])).toEqual([['Instalment call', '₹5,000 needed for Session 2']]);
    expect(t[1]).toMatchObject({ status: 'locked', statusNote: '₹5,000 needed' });
  });
});
