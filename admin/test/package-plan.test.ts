import { describe, expect, it } from 'vitest';
import {
  PLAN_REPLACED,
  instalmentStates,
  instalmentsOf,
  parsePlan,
  parsePlanReason,
  planEvents,
  planMilestones,
  planText,
  readPlans,
  type PackagePlan,
} from '../lib/package-plan';
import { buildPackageJourney, sessionRequiredPaise } from '../lib/sessions';
import { crmTaskContext } from '../lib/calls';

// The same cases as the database test (supabase/staging/staging-test-package-plans.sql): the form and the database
// must refuse and accept the same plans, and count the same amount needed before a session.

const TOTAL = 3_150_000;
const PKG = { totalPaise: TOTAL, sessions: 8 };
const STANDARD = [
  { session: 1, paid_paise: 1_000_000 },
  { session: 2, paid_paise: 1_500_000 },
  { session: 3, paid_paise: 2_500_000 },
  { session: 4, paid_paise: 3_150_000 },
];
const rows = (...p: (number | string)[]) => {
  const out: { session: string; amount: string }[] = [];
  for (let i = 0; i < p.length; i += 2) out.push({ session: String(p[i]), amount: String(p[i + 1]) });
  return out;
};
const plan = (over: Partial<PackagePlan> & { instalments: PackagePlan['instalments'] }): PackagePlan => ({
  id: 'p1',
  milestones: planMilestones(over.instalments),
  start_paise: over.instalments[0].amount_paise,
  total_paise: TOTAL,
  reason: 'Agreed with the client',
  created_at: '2026-12-05T10:00:00+05:30',
  created_by_name: 'Test Super Admin',
  ended_at: null,
  ended_by_name: null,
  ended_reason: null,
  ...over,
});

describe('parsePlan', () => {
  it('half before Session 1 and half before Session 5', () => {
    expect(parsePlan(rows(1, '15,750', 5, 15750), PKG)).toEqual({
      ok: true,
      value: [
        { session: 1, amount_paise: 1_575_000 },
        { session: 5, amount_paise: 1_575_000 },
      ],
    });
  });

  it('three parts after every two sessions, one part per session, and a single instalment', () => {
    expect(parsePlan(rows(1, 11000, 3, 6834, 5, 6833, 7, 6833), PKG).ok).toBe(true);
    expect(parsePlan(rows(1, 3937, 2, 3937, 3, 3937, 4, 3937, 5, 3937, 6, 3937, 7, 3937, 8, 3941), PKG).ok).toBe(true);
    expect(parsePlan(rows(1, 31500), PKG).ok).toBe(true);
  });

  it('a row with no amount is dropped; nothing typed is refused', () => {
    expect(parsePlan([...rows(1, 15750, 5, 15750), { session: '6', amount: '' }], PKG).ok).toBe(true);
    expect(parsePlan([{ session: '1', amount: '' }], PKG)).toEqual({ ok: false, error: 'Add at least one instalment.' });
  });

  it('the first instalment is before Session 1', () => {
    expect(parsePlan(rows(2, 15750, 5, 15750), PKG)).toEqual({ ok: false, error: 'The first instalment is paid before Session 1.' });
  });

  it('sessions go up, from 1 to the number of sessions', () => {
    const error = 'Instalment sessions must go up, from 1 to 8.';
    expect(parsePlan(rows(1, 10000, 5, 10000, 5, 11500), PKG)).toEqual({ ok: false, error });
    expect(parsePlan(rows(1, 10000, 5, 10000, 3, 11500), PKG)).toEqual({ ok: false, error });
    expect(parsePlan(rows(1, 15750, 9, 15750), PKG)).toEqual({ ok: false, error });
  });

  it('whole rupees above zero', () => {
    expect(parsePlan(rows(1, '15750.50', 5, 15749), PKG).ok).toBe(false);
    expect(parsePlan(rows(1, 0, 5, 31500), PKG)).toEqual({ ok: false, error: 'Enter each amount in whole rupees.' });
    expect(parsePlan(rows(1, 'abc'), PKG).ok).toBe(false);
  });

  it('the instalments add up to exactly the package amount: the price never changes', () => {
    expect(parsePlan(rows(1, 15750, 5, 15000), PKG)).toEqual({
      ok: false,
      error: 'The instalments add up to ₹30,750. They must add up to the package amount (₹31,500).',
    });
    expect(parsePlan(rows(1, 15750, 5, 16000), PKG)).toEqual({
      ok: false,
      error: 'The instalments add up to ₹31,750. They must add up to the package amount (₹31,500).',
    });
  });

  it('at most one instalment per session', () => {
    expect(parsePlan(rows(1, 1, 2, 1, 3, 1, 4, 1, 5, 1, 6, 1, 7, 1, 8, 1, 8, 1), PKG).ok).toBe(false);
  });
});

describe('parsePlanReason', () => {
  it('3 to 300 characters, trimmed', () => {
    expect(parsePlanReason('  Client asked for two halves  ')).toEqual({ ok: true, value: 'Client asked for two halves' });
    expect(parsePlanReason(' a ').ok).toBe(false);
    expect(parsePlanReason('x'.repeat(301)).ok).toBe(false);
    expect(parsePlanReason(null).ok).toBe(false);
  });
});

describe('milestones and instalments', () => {
  it('milestones are the running total of the instalments', () => {
    expect(planMilestones([{ session: 1, amount_paise: 1_100_000 }, { session: 3, amount_paise: 683_400 }, { session: 5, amount_paise: 683_300 }, { session: 7, amount_paise: 683_300 }])).toEqual([
      { session: 1, paid_paise: 1_100_000 },
      { session: 3, paid_paise: 1_783_400 },
      { session: 5, paid_paise: 2_466_700 },
      { session: 7, paid_paise: 3_150_000 },
    ]);
  });

  it('the standard plan from Settings as instalments: ₹10,000 · ₹5,000 · ₹10,000 · ₹6,500', () => {
    expect(instalmentsOf(STANDARD, TOTAL)).toEqual([
      { session: 1, amount_paise: 1_000_000 },
      { session: 2, amount_paise: 500_000 },
      { session: 3, amount_paise: 1_000_000 },
      { session: 4, amount_paise: 650_000 },
    ]);
    // Round trip: the same milestones again.
    expect(planMilestones(instalmentsOf(STANDARD, TOTAL))).toEqual(STANDARD);
  });

  it('a milestone above the package amount is capped, and one that adds nothing is left out', () => {
    expect(instalmentsOf([{ session: 1, paid_paise: 1_000_000 }, { session: 2, paid_paise: 9_999_999 }, { session: 3, paid_paise: 9_999_999 }], TOTAL)).toEqual([
      { session: 1, amount_paise: 1_000_000 },
      { session: 2, amount_paise: 2_150_000 },
    ]);
  });

  it('what a session needs follows the plan (the same rule as the database)', () => {
    const half = planMilestones([{ session: 1, amount_paise: 1_575_000 }, { session: 5, amount_paise: 1_575_000 }]);
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => sessionRequiredPaise(half, n, TOTAL))).toEqual([1_575_000, 1_575_000, 1_575_000, 1_575_000, TOTAL, TOTAL, TOTAL, TOTAL]);
    const perSession = planMilestones([1, 2, 3, 4, 5, 6, 7].map((n) => ({ session: n, amount_paise: 393_700 })).concat({ session: 8, amount_paise: 394_100 }));
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => sessionRequiredPaise(perSession, n, TOTAL))).toEqual([393_700, 787_400, 1_181_100, 1_574_800, 1_968_500, 2_362_200, 2_755_900, TOTAL]);
  });

  it('"₹15,750 before Session 1 · ₹15,750 before Session 5"', () => {
    expect(planText([{ session: 1, amount_paise: 1_575_000 }, { session: 5, amount_paise: 1_575_000 }])).toBe('₹15,750 before Session 1 · ₹15,750 before Session 5');
  });
});

describe('instalmentStates', () => {
  const three = [
    { session: 1, amount_paise: 1_100_000 },
    { session: 3, amount_paise: 683_400 },
    { session: 5, amount_paise: 1_366_600 },
  ];
  it('payments fill the instalments in order', () => {
    expect(instalmentStates(three, 0).map((i) => i.state)).toEqual(['due', 'due', 'due']);
    expect(instalmentStates(three, 1_100_000).map((i) => i.state)).toEqual(['paid', 'due', 'due']);
    const part = instalmentStates(three, 1_300_000);
    expect(part.map((i) => i.state)).toEqual(['paid', 'part', 'due']);
    expect(part[1].paid_paise).toBe(200_000);
    expect(part.map((i) => i.upTo_paise)).toEqual([1_100_000, 1_783_400, TOTAL]);
    expect(instalmentStates(three, TOTAL).map((i) => i.state)).toEqual(['paid', 'paid', 'paid']);
  });
});

describe('readPlans and planEvents', () => {
  const raw = [
    {
      id: 'b',
      purchase_id: 'x',
      instalments: [{ session: 1, amount_paise: 1_000_000 }, { session: 4, amount_paise: 2_150_000 }],
      milestones: [],
      start_paise: 1_000_000,
      total_paise: TOTAL,
      reason: 'Rest before the fourth session',
      created_at: '2026-12-06T10:00:00+05:30',
      created_by_name: 'Admin',
      ended_at: null,
      ended_by_name: null,
      ended_reason: null,
    },
    {
      id: 'a',
      purchase_id: 'x',
      instalments: [{ session: 1, amount_paise: 1_575_000 }, { session: 5, amount_paise: 1_575_000 }],
      milestones: [],
      start_paise: 1_575_000,
      total_paise: TOTAL,
      reason: 'Two halves',
      created_at: '2026-12-05T10:00:00+05:30',
      created_by_name: 'Admin',
      ended_at: '2026-12-06T10:00:00+05:30',
      ended_by_name: 'Admin',
      ended_reason: PLAN_REPLACED,
    },
  ];

  it('the plan in use is the one not ended; every version is kept, oldest first', () => {
    const { plan: current, plans } = readPlans(raw);
    expect(current?.id).toBe('b');
    expect(plans.map((p) => p.id)).toEqual(['a', 'b']);
    expect(current?.milestones).toEqual([{ session: 1, paid_paise: 1_000_000 }, { session: 4, paid_paise: TOTAL }]);
    expect(readPlans(null)).toEqual({ plan: null, plans: [] });
  });

  it('made, then changed: two lines with the instalments, the reason and who', () => {
    const events = planEvents(readPlans(raw).plans);
    expect(events.map((e) => e.title)).toEqual(['Custom payment plan made', 'Custom payment plan changed']);
    expect(events[0].detail).toBe('₹15,750 before Session 1 · ₹15,750 before Session 5 · Reason: Two halves');
    expect(events[1].by).toBe('Admin');
  });

  it('back to the standard plan is its own line; a plan made after it is "made" again', () => {
    const ended = plan({ instalments: [{ session: 1, amount_paise: TOTAL }], ended_at: '2026-12-07T10:00:00+05:30', ended_by_name: 'Admin', ended_reason: 'Client will pay as usual' });
    const again = plan({ id: 'p2', instalments: [{ session: 1, amount_paise: TOTAL }], created_at: '2026-12-08T10:00:00+05:30' });
    expect(planEvents([again, ended]).map((e) => e.title)).toEqual(['Custom payment plan made', 'Back to the standard payment plan', 'Custom payment plan made']);
    expect(planEvents([ended])[1].detail).toBe('Reason: Client will pay as usual');
  });
});

describe('the package journey follows a custom plan', () => {
  const half = plan({ instalments: [{ session: 1, amount_paise: 1_575_000 }, { session: 5, amount_paise: 1_575_000 }] });
  const journey = buildPackageJourney(
    { sessionsTotal: 8, totalPaise: TOTAL, paidPaise: 1_575_000, milestones: half.milestones, sessions: [], payments: [], calls: [], plans: [half] },
    new Date('2026-12-05T12:00:00+05:30')
  );

  it('sessions 1 to 4 are open to book in turn, sessions 5 to 8 are locked for ₹15,750', () => {
    expect(journey.slice(0, 4).map((t) => t.status)).toEqual(['upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(journey[0].canBook).toBe(true);
    expect(journey.slice(4).map((t) => [t.status, t.neededPaise])).toEqual([
      ['locked', 1_575_000],
      ['locked', 1_575_000],
      ['locked', 1_575_000],
      ['locked', 1_575_000],
    ]);
  });

  it('the plan is a line under the session that was next when it was made', () => {
    expect(journey[0].items.map((i) => i.title)).toEqual(['Custom payment plan made']);
    expect(journey[0].items[0].by).toBe('Test Super Admin');
  });
});

describe('CRM task lines when a plan asks for more than is paid', () => {
  const base = { session_no: 1, paid_paise: 1_000_000, total_paise: TOTAL, slot: null, counsellor_name: null, last_done_at: null };
  it('Welcome call: the amount needed for Session 1, else "book Session 1"', () => {
    expect(crmTaskContext({ ...base, kind: 'welcome', needed_paise: 575_000 })).toBe('Paid ₹10,000 of ₹31,500 · ₹5,750 needed for Session 1');
    expect(crmTaskContext({ ...base, kind: 'welcome', needed_paise: 0 })).toBe('Paid ₹10,000 of ₹31,500 · book Session 1');
  });
  it('Session booking call: the amount needed when the plan changed after the call was made', () => {
    expect(crmTaskContext({ ...base, kind: 'session_booking', session_no: 2, needed_paise: 1_000_000 })).toBe('₹10,000 needed for Session 2');
    expect(crmTaskContext({ ...base, kind: 'session_booking', session_no: 2, needed_paise: 0 })).toBe('Session 2 is paid');
  });
});
