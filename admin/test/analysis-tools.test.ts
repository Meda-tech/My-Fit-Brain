import { describe, expect, it } from 'vitest';

import { bucketLabel, bucketOf, bucketsIn, defaultEvery, nextDays, previousPeriod, readyPeriod, resolvePeriod, weekdayLabel, type Period } from '../lib/analysis/dates';
import { median, methodText, outcomeText, pageNote, paymentStateLabel, pct, placeName, reasonLabel, slotText, spanText, tally, workingSpan, type StaffName } from '../lib/analysis/format';
import { renderClients, type ClientRow } from '../lib/analysis/tools/find-clients';
import { renderCallReport, type CallDetail, type OwnedRow } from '../lib/analysis/tools/get-call-report';
import { renderClientSummary, type ClientFacts } from '../lib/analysis/tools/get-client-summary';
import { renderTimeline, timelineEvents, type PersonRow, type TimelineData } from '../lib/analysis/tools/get-client-timeline';
import { renderAvailability, type DayRow } from '../lib/analysis/tools/get-counsellor-availability';
import { renderFunnel, type FunnelRow } from '../lib/analysis/tools/get-funnel';
import { changeText, renderOverview, type OverviewNumbers } from '../lib/analysis/tools/get-overview';
import { renderPaymentSummary, type MoneyRow } from '../lib/analysis/tools/get-payment-summary';
import { renderPurchaseSummary, type SummaryRow } from '../lib/analysis/tools/get-purchase-summary';
import { renderSessionSummary, sessionGaps, type AnySession, type PeriodSession } from '../lib/analysis/tools/get-session-summary';
import { renderScorecard, type ScorecardData } from '../lib/analysis/tools/get-team-scorecard';
import { renderTrend } from '../lib/analysis/tools/get-trend';
import { PAGE_ROWS_MAX, assessmentOf, clientFilter, pageOf, staffAs } from '../lib/analysis/tools/inputs';
import { renderAttempts, type AttemptLine } from '../lib/analysis/tools/list-call-attempts';
import { renderCalls, type CallLine } from '../lib/analysis/tools/list-calls';
import { joinNotInterested, renderNotInterested, type GoneAttempt, type GoneRow } from '../lib/analysis/tools/list-not-interested';
import { renderPackages, type PackageLine, type PackageTotals } from '../lib/analysis/tools/list-packages';
import { mergePayments, renderPayments, type PaymentLine } from '../lib/analysis/tools/list-payments';
import { renderPendingMoney, type BalanceRow, type MoneyLine } from '../lib/analysis/tools/list-pending-money';
import { renderPresentations, type PresentationLine } from '../lib/analysis/tools/list-presentations';
import { renderSessions, type SessionLine } from '../lib/analysis/tools/list-sessions';
import { AskAgain } from '../lib/analysis/tools/types';
import { inputsText, tookText } from '../lib/analysis/usage-text';

// The pure parts of the tools added in step 4: helpers, inputs, and how rows become an answer.
// The queries themselves are tried on staging; here every answer is built from sample rows.

// Saturday, 12 December 2026, 4:10 pm in India.
const NOW = new Date('2026-12-12T10:40:00Z');
const at = (text: string) => new Date(`${text}+05:30`);
const week = readyPeriod('last_7_days', NOW);
const month = readyPeriod('this_month', NOW);

const reetu: StaffName = { staff_id: 'c1', name: 'Reetu Sharma', role: 'coordinator', is_active: true };
const anushka: StaffName = { staff_id: 'm1', name: 'Anushka Rao', role: 'crm', is_active: true };
const preeti: StaffName = { staff_id: 'k1', name: 'Preeti Nair', role: 'counsellor', is_active: true };

describe('helpers', () => {
  it('the stretch just before a period has the same length', () => {
    expect(previousPeriod(week)).toMatchObject({ from: '2026-11-29', to: '2026-12-05' });
    expect(previousPeriod(week).label).toBe('the 7 days before (29 Nov 2026 to 5 Dec 2026)');
    expect(previousPeriod(readyPeriod('today', NOW))).toMatchObject({ from: '2026-12-11', to: '2026-12-11', label: 'the day before (11 Dec 2026)' });
    expect(previousPeriod(month)).toMatchObject({ from: '2026-11-19', to: '2026-11-30' });
  });

  it('the next days start today', () => {
    expect(nextDays(NOW, 7)).toMatchObject({ from: '2026-12-12', to: '2026-12-18', label: 'Next 7 days (12 Dec 2026 to 18 Dec 2026)' });
    expect(weekdayLabel('2026-12-13')).toBe('Sun, 13 Dec 2026');
  });

  it('buckets: days, weeks from Monday, months; India dates', () => {
    expect(bucketOf(new Date('2026-12-11T18:30:00Z'), 'day')).toBe('2026-12-12'); // midnight in India
    expect(bucketOf(at('2026-12-13T10:00:00'), 'week')).toBe('2026-12-07'); // Sunday belongs to the week of Monday the 7th
    expect(bucketOf(at('2026-12-13T10:00:00'), 'month')).toBe('2026-12');
    expect(bucketsIn(week, 'day')).toHaveLength(7);
    expect(bucketsIn(week, 'week')).toEqual(['2026-11-30', '2026-12-07']);
    expect(bucketsIn(readyPeriod('all_time', NOW), 'month')).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(bucketLabel('2026-12-07', 'week')).toBe('Week of 7 Dec 2026');
    expect(bucketLabel('2026-12', 'month')).toBe('Dec 2026');
    expect(defaultEvery(week)).toBe('day');
    expect(defaultEvery(readyPeriod('all_time', NOW))).toBe('week');
  });

  it('numbers in words', () => {
    expect(pct(3, 4)).toBe('75%');
    expect(pct(0, 0)).toBe('—');
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 2])).toBe(3);
    expect(median([])).toBeNull();
    expect(spanText(20 * 60_000)).toBe('under 1 hour');
    expect(spanText(5 * 3_600_000)).toBe('5 hours');
    expect(spanText(3 * 86_400_000)).toBe('3 days');
    expect(spanText(null)).toBe('—');
    expect(workingSpan(25)).toBe('25 min');
    expect(workingSpan(200)).toBe('3 h');
    expect(workingSpan(2 * 540 + 30)).toBe('2 working days');
    expect(changeText(9, 6)).toBe('+3 (+50%)');
    expect(changeText(2, 4)).toBe('−2 (−50%)');
    expect(changeText(3, 0)).toBe('+3');
    expect(changeText(5, 5)).toBe('same');
    expect(changeText(1_050_000, 700_000, true)).toBe('+₹3,500 (+50%)');
  });

  it('the words of the screens', () => {
    expect(methodText(false, null)).toBe('Razorpay');
    expect(methodText(true, 'upi')).toBe('Manual · UPI');
    expect(methodText(true, 'bank_transfer')).toBe('Manual · Bank transfer');
    expect(paymentStateLabel('refund_needed')).toBe('Refund needed');
    expect(paymentStateLabel('failed')).toBe('Payment failed');
    expect(reasonLabel('too_costly')).toBe('Too costly');
    expect(reasonLabel(null)).toBe('—');
    expect(outcomeText('package', 'done')).toBe('Client agreed');
    expect(outcomeText('payment', null)).toBe('—');
    expect(slotText('2026-11-22', '21:00:00', '21:30:00')).toBe('Sun, 22 Nov 2026, 9:00–9:30 pm');
    expect(slotText('2026-11-22', null, null)).toBe('Sun, 22 Nov 2026');
    expect(slotText(null, null, null)).toBe('—');
  });

  it('the same place written in two ways counts once', () => {
    expect(placeName('  new DELHI ')).toBe('New Delhi');
    expect(placeName('hisar')).toBe('Hisar');
    expect(placeName(null)).toBe('Not given');
    expect(tally(['Hisar', 'hisar ', 'Delhi'].map((city) => ({ city })), (r) => placeName(r.city))).toEqual([['Hisar', 2], ['Delhi', 1]]);
  });

  it('a page of a long list says which rows it holds', () => {
    expect(pageNote(50, 50, 1, 50)).toBeNull();
    expect(pageNote(50, 120, 1, 50)).toBe('Showing rows 1 to 50 of 120. For the next rows ask again with "page": 2 (same inputs).');
    expect(pageNote(20, 120, 3, 50)).toBe('Showing rows 101 to 120 of 120 (the last page).');
    expect(pageNote(0, 120, 9, 50)).toBe('There is no page 9: the list has 120 rows.');
  });

  it('the usage log in words', () => {
    expect(inputsText({ period: 'last_7_days', staff: 'Reetu', late_now: true, metrics: ['calls_made', 'registrations'] })).toBe('period: last 7 days · staff: Reetu · late now: true · metrics: calls made, registrations');
    expect(inputsText({})).toBe('No inputs');
    expect(tookText(430)).toBe('0.4 s');
    expect(tookText(12_400)).toBe('12 s');
  });
});

describe('inputs', () => {
  it('a client is found by name, by the last 4 digits, or both; never by a whole number', () => {
    expect(clientFilter(undefined)).toEqual({ name: null, ending: null, text: null });
    expect(clientFilter('asha')).toEqual({ name: '%asha%', ending: null, text: 'client: "asha"' });
    expect(clientFilter('4521')).toEqual({ name: null, ending: '4521', text: 'client: mobile ending 4521' });
    expect(clientFilter('Asha Rao (mobile ending 4521)')).toEqual({ name: '%Asha Rao%', ending: '4521', text: 'client: "Asha Rao", mobile ending 4521' });
    expect(clientFilter('a%_b').name).toBe('%a\\%\\_b%'); // % and _ are letters here, not wildcards
    expect(() => clientFilter('9876543210')).toThrow(AskAgain);
    expect(() => clientFilter('+91 98765 43210')).toThrow(AskAgain);
    expect(() => clientFilter('asha 45')).toThrow(AskAgain);
    expect(() => clientFilter('a')).toThrow(AskAgain);
  });

  it('pages: 50 rows by default, and not endlessly deep', () => {
    expect(pageOf({})).toEqual({ limit: 50, page: 1, offset: 0 });
    expect(pageOf({ limit: 20, page: 3 })).toEqual({ limit: 20, page: 3, offset: 40 });
    expect(() => pageOf({ limit: 200, page: PAGE_ROWS_MAX / 200 + 1 })).toThrow(AskAgain);
  });

  it('a staff member must fit the part the list needs', () => {
    expect(staffAs(null, ['crm', 'coordinator'], 'a CRM person or a coordinator')).toBeNull();
    expect(staffAs(anushka, ['crm', 'coordinator'], 'a CRM person or a coordinator')).toBe('crm');
    expect(() => staffAs(preeti, ['crm', 'coordinator'], 'a CRM person or a coordinator')).toThrow('Preeti Nair is not a CRM person or a coordinator.');
    expect(assessmentOf(' ia ')).toBe('IA');
    expect(assessmentOf(undefined)).toBeNull();
  });

  it('own dates may reach into the future (upcoming slots)', () => {
    expect(resolvePeriod({ from: '2026-12-14', to: '2026-12-20' }, NOW)).toMatchObject({ ok: true, period: { from: '2026-12-14', to: '2026-12-20' } });
  });
});

// --- Sample rows -------------------------------------------------------------------------------------------------------

function funnelRow(over: Partial<FunnelRow>): FunnelRow {
  return {
    assessment_code: 'IA', coordinator_name: 'Reetu Sharma', source: 'pay_page', status: 'not_paid', before_system: false, is_open: false, not_interested: false,
    first_tried_at: at('2026-12-07T10:00:00'), paid_at: null, logged_in_at: null, assessment_started_at: null, assessment_completed_at: null,
    presentation_booked_at: null, presentation_done_at: null, package_first_paid_at: null, package_started_at: null, package_fully_paid: false,
    ...over,
  };
}

const NUMBERS: OverviewNumbers = {
  people_new: 9, people_new_registered: 6, registered: 6, tries: 12, tries_people: 9, assessment_paid: 6, assessment_paise: 2_100_000,
  package_paid: 2, package_paise: 2_000_000, completed: 4, presentations_booked: 3, presentations_done: 2, packages_started: 1, sessions_done: 5,
  not_interested: 1, under_18: 0, calls_made: 20, calls_on_time: 15,
};

describe('answers: the whole business', () => {
  it('overview: next to the stretch before, with the change', () => {
    const before = { period: previousPeriod(week), n: { ...NUMBERS, people_new: 6, people_new_registered: 5, assessment_paid: 4, assessment_paise: 1_400_000, package_paid: 2, package_paise: 2_000_000, sessions_done: 0 } };
    const text = renderOverview(week, NUMBERS, [], [], NOW, before);
    expect(text).toContain('| In this period | Number | The stretch before | Change |');
    expect(text).toContain('| People who came for the first time | 9 (6 registered so far) | 6 (5 registered so far) | +3 (+50%) |');
    expect(text).toContain('| Assessment payments received | 6 · ₹21,000 | 4 · ₹14,000 | +₹7,000 (+50%) |');
    expect(text).toContain('| Package payments received | 2 · ₹20,000 | 2 · ₹20,000 | same |');
    expect(text).toContain('| Sessions done | 5 | 0 | +5 |');
    expect(text).toContain('"The stretch before" is the 7 days before (29 Nov 2026 to 5 Dec 2026).');
    // Without it, the table is the plain one.
    expect(renderOverview(week, NUMBERS, [], [], NOW)).toContain('| In this period | Number |\n');
  });

  it('funnel: a later step counts for the earlier ones, and each step is a share of the start', () => {
    const rows = [
      funnelRow({}),
      funnelRow({ status: 'paid', paid_at: at('2026-12-07T10:20:00'), logged_in_at: at('2026-12-07T10:30:00') }),
      funnelRow({ status: 'paid', paid_at: at('2026-12-07T10:20:00'), logged_in_at: at('2026-12-07T11:00:00'), assessment_started_at: at('2026-12-07T11:05:00'), assessment_completed_at: at('2026-12-07T12:00:00') }),
      // Marked done by an admin with no booking time kept: still counts as booked.
      funnelRow({ status: 'paid', assessment_code: 'MA', paid_at: at('2026-12-08T10:00:00'), assessment_completed_at: at('2026-12-08T12:00:00'), presentation_done_at: at('2026-12-09T12:00:00'), package_started_at: at('2026-12-10T12:00:00') }),
    ];
    const text = renderFunnel({ period: week, countFrom: 'tried', filters: [], rows, leftOut: 2, splitBy: 'assessment', cut: false, now: NOW });
    expect(text).toContain('| Tried to pay | 4 |');
    expect(text).toMatch(/\| Paid \| 3 \| 75% \|/);
    expect(text).toMatch(/\| Completed the assessment \| 2 \| 50% \|/);
    expect(text).toMatch(/\| Report presentation booked \| 1 \| 25% \|/);
    expect(text).toMatch(/\| Package started \(with CRM\) \| 1 \| 25% \|/);
    expect(text).toContain('IA');
    expect(text).toContain('MA');
    expect(text).toContain('2');
    expect(renderFunnel({ period: week, countFrom: 'paid', filters: [], rows: [], leftOut: 0, splitBy: null, cut: false, now: NOW })).toContain('No');
  });

  it('trend: one row per bucket, also the empty ones, with a total', () => {
    const text = renderTrend(
      week,
      'day',
      [
        { metric: 'assessments_paid', points: [{ at: at('2026-12-07T10:00:00') }, { at: at('2026-12-07T23:50:00') }, { at: at('2026-12-12T09:00:00') }] },
        { metric: 'money_received', points: [{ at: at('2026-12-07T10:00:00'), paise: 350_000 }, { at: at('2026-12-12T09:00:00'), paise: 1_000_000 }] },
      ],
      false,
      NOW,
    );
    expect(text).toContain('| Day | Assessments paid | Money received (all) |');
    expect(text).toContain('| 7 Dec 2026 | 2 | ₹3,500 |');
    expect(text).toContain('| 8 Dec 2026 | 0 | ₹0 |');
    expect(text).toContain('| 12 Dec 2026 | 1 | ₹10,000 |');
    expect(text).toContain('| **Total** | 3 | ₹13,500 |');
    expect(text.split('\n').filter((l) => l.startsWith('| ')).length).toBe(1 + 1 + 7 + 1); // heading, rule line, 7 days, total
  });
});

describe('answers: clients and purchases', () => {
  it('purchase summary: by stage, Not interested apart, money only from paid rows', () => {
    const row = (over: Partial<SummaryRow>): SummaryRow => ({ status: 'paid', stage_now: 'assessment_not_started', not_interested: false, assessment_code: 'IA', coordinator_name: 'Reetu Sharma', source: 'pay_page', is_open: true, amount_paise: 350_000, at: at('2026-12-08T10:00:00'), ...over });
    const rows = [row({}), row({ stage_now: 'package_call' }), row({ stage_now: 'presentation_booking', not_interested: true, is_open: false }), row({ status: 'not_paid', stage_now: 'payment', is_open: false })];
    const text = renderPurchaseSummary({ period: month, groupBy: 'stage', filters: [], rows, cut: false, now: NOW });
    expect(text).toContain('| Assessment not started | 1 | 1 | 0 | 0 | 1 | ₹3,500 |');
    expect(text).toContain('| Not interested | 1 | 1 | 0 | 1 | 0 | ₹3,500 |');
    expect(text).toContain('| Payment | 1 | 0 | 1 | 0 | 0 | ₹0 |');
    expect(text).toContain('| **Total** | 4 | 3 | 1 | 1 | 2 | ₹10,500 |');
    expect(renderPurchaseSummary({ period: month, groupBy: 'coordinator', filters: [], rows: [], cut: false, now: NOW })).toContain('No purchases or tries match.');
  });

  it('client summary: counts only, places tidied', () => {
    const c = (over: Partial<ClientFacts>): ClientFacts => ({ gender: 'Female', age_band: '25-34', city: 'Hisar', state: 'Haryana', registered_at: at('2026-12-02T10:00:00'), added_by_staff: false, ...over });
    const text = renderClientSummary({ period: month, clients: [c({}), c({ city: ' hisar', gender: 'Male', age_band: '35-44' }), c({ city: 'Delhi', state: 'delhi', age_band: null, added_by_staff: true })], came: { came: 5, registered: 3 }, under18: 1, top: 15, cut: false, now: NOW });
    expect(text).toContain('**3 clients registered** (1 added by staff, the rest registered themselves)');
    expect(text).toContain('People who came for the first time in this period: 5, of them 3 registered so far. Stopped at registration as under 18: 1.');
    expect(text).toMatch(/\| Hisar \| 2 \|/);
    expect(text).toMatch(/\| Female \| 2 \|/);
    expect(text).toMatch(/\| Not given \| 1 \|/);
    expect(text).not.toMatch(/Asha|4521/);
  });

  it('find clients: a name and the last 4 digits, who looks after them, and where they stand', () => {
    const rows: ClientRow[] = [
      { name: 'Asha Rao', mobile_ending: '4521', registered_at: at('2026-12-01T10:00:00'), coordinator_name: 'Reetu Sharma', crm_name: null, counsellor_names: 'Preeti Nair', paid: 1, unpaid: 0, packages: 0, latest_code: 'IA', latest_stage: 'package_call', latest_left_at: null },
    ];
    const text = renderClients({ filters: ['client: "asha"'], total: 1, rows, unregistered: [{ mobile_ending: '9911', first_seen_at: at('2026-12-05T10:00:00'), tries: 2 }], page: 1, limit: 50, now: NOW });
    expect(text).toContain('Asha Rao (mobile ending 4521)');
    expect(text).toContain('Reetu Sharma');
    expect(text).toContain('Package call');
    expect(text).toContain('mobile ending 9911');
    expect(renderClients({ filters: [], total: 0, rows: [], unregistered: [], page: 1, limit: 50, now: NOW })).toContain('No registered client matches.');
  });

  it('timeline: everything that happened to one person, in order', () => {
    const person: PersonRow = { person_id: 'p1', name: 'Asha Rao', mobile_ending: '4521', registered: true, first_seen_at: at('2026-12-01T09:50:00') };
    const d: TimelineData = {
      client: { registered_at: at('2026-12-01T10:10:00'), added_by_staff: false, coordinator_name: 'Reetu Sharma', crm_name: null, counsellor_names: 'Preeti Nair' },
      purchases: [{ assessment_code: 'IA', status: 'paid', stage_now: 'package_call', not_interested_at: null, not_interested_on: null, logged_in_at: at('2026-12-01T10:05:00'), assessment_started_at: at('2026-12-01T10:20:00'), assessment_completed_at: at('2026-12-01T11:00:00'), before_system: false }],
      payments: [{ assessment_code: 'IA', tried_at: at('2026-12-01T09:50:00'), paid_at: at('2026-12-01T09:55:00'), payment_state: 'paid', manual: false, method: 'upi', amount_paise: 350_000, recorded_by_name: null }],
      calls: [{ kind: 'booking', session_no: null, team: 'coordinator', owner_name: 'Reetu Sharma', shows_at: at('2026-12-01T11:00:00'), first_due_at: at('2026-12-01T13:00:00'), closed_at: at('2026-12-01T12:30:00'), outcome: 'booked', attempts: 1 }],
      attempts: [{ kind: 'booking', session_no: null, team: 'coordinator', at: at('2026-12-01T12:00:00'), made_by_name: 'Reetu Sharma', choice: 'talked', reason: null, follow_up_at: at('2026-12-01T15:00:00'), on_time: true }],
      presentations: [{ counsellor_name: 'Preeti Nair', day: '2026-12-03', start_time: '10:00:00', end_time: '10:30:00', booked_at: at('2026-12-01T12:30:00'), booked_by_name: 'Reetu Sharma', cancelled_at: null, cancelled_by_name: null, done_at: at('2026-12-03T10:35:00'), done_by_name: 'Preeti Nair', marked_by_admin: false, reschedules: 0 }],
      packagePayments: [],
      packages: [],
      sessions: [],
    };
    const events = timelineEvents(person, d);
    const times = events.map((e) => new Date(e.at).getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times); // oldest first
    const text = renderTimeline(person, d, 1, NOW);
    expect(text).toContain('Asha Rao (mobile ending 4521)');
    expect(text).toContain('₹3,500');
    expect(text).toContain('Talked to client');
    expect(text).toContain('Thu, 3 Dec 2026, 10:00–10:30 am');
    expect(text.indexOf('₹3,500')).toBeLessThan(text.indexOf('Talked to client'));
    expect(text).not.toMatch(/\d{10}/);
  });

  it('not interested: the reason and who marked it come from the call that closed it', () => {
    const rows: GoneRow[] = [
      { purchase_id: 'u1', client_name: 'Ravi Kumar', mobile_ending: '1200', assessment_code: 'IA', status: 'not_paid', coordinator_name: 'Reetu Sharma', not_interested_at: 'payment', not_interested_on: at('2026-12-09T15:00:00') },
      { purchase_id: 'u2', client_name: 'Meena Shah', mobile_ending: '7788', assessment_code: 'MA', status: 'paid', coordinator_name: 'Reetu Sharma', not_interested_at: 'package', not_interested_on: at('2026-12-10T12:00:00') },
    ];
    const attempts: GoneAttempt[] = [
      { purchase_id: 'u1', kind: 'payment', at: at('2026-12-09T15:00:00'), made_by_name: 'Reetu Sharma', reason: 'too_costly', attempt_no: 3 },
    ];
    const lines = joinNotInterested(rows, attempts);
    expect(lines[0]).toMatchObject({ reason: 'too_costly', marked_by: 'Reetu Sharma', calls_before: 2 });
    expect(lines[1]).toMatchObject({ reason: null, marked_by: null, calls_before: null });
    const text = renderNotInterested({ period: month, filters: [], lines, page: 1, limit: 50, cut: false, now: NOW });
    expect(text).toContain('Ravi Kumar (mobile ending 1200)');
    expect(text).toContain('Too costly');
    expect(text).toContain('Payment call');
    expect(text).toContain('Package call');
    expect(renderNotInterested({ period: month, filters: [], lines: [], page: 1, limit: 50, cut: false, now: NOW })).toMatch(/Nobody|No /);
  });
});

describe('answers: the team and its calls', () => {
  const owned: OwnedRow[] = [{ owner_id: 'c1', owner_name: 'Reetu Sharma', team: 'coordinator', given: 4, due: 4, on_time: 1, late: 2, never: 0, overdue: 1, client_first: 0, not_due: 0 }];

  it('call report: how late the late calls were, in working time, and day by day', () => {
    const detail: CallDetail = {
      perDay: true,
      cut: false,
      calls: [
        // Due Mon 7 Dec 11:00, called 11:30: on time is not late.
        { owner_name: 'Reetu Sharma', shows_at: at('2026-12-07T09:00:00'), first_due_at: at('2026-12-07T11:00:00'), first_attempt_at: at('2026-12-07T10:30:00'), response: 'called_on_time' },
        // Due Mon 7 Dec 5:00 pm, called Tue 8 Dec 10:00 am: 1 h that day + 1 h the next = 2 working hours.
        { owner_name: 'Reetu Sharma', shows_at: at('2026-12-07T15:00:00'), first_due_at: at('2026-12-07T17:00:00'), first_attempt_at: at('2026-12-08T10:00:00'), response: 'called_late' },
        // Due Tue 8 Dec 12:00, called 12:30: 30 min.
        { owner_name: 'Reetu Sharma', shows_at: at('2026-12-08T10:00:00'), first_due_at: at('2026-12-08T12:00:00'), first_attempt_at: at('2026-12-08T12:30:00'), response: 'called_late' },
        // Due Sat 12 Dec 3:00 pm, nobody called: 1 h 10 min so far.
        { owner_name: 'Reetu Sharma', shows_at: at('2026-12-12T13:00:00'), first_due_at: at('2026-12-12T15:00:00'), first_attempt_at: null, response: 'open_overdue' },
      ],
      attempts: [{ at: at('2026-12-07T10:30:00'), on_time: true }, { at: at('2026-12-08T10:00:00'), on_time: false }, { at: at('2026-12-08T12:30:00'), on_time: false }],
    };
    const text = renderCallReport({ period: week, staff: reetu, team: null, kind: null, owned, made: [], calls: null, detail, now: NOW });
    expect(text).toContain('**How late the late calls were**');
    // Usual = the middle of 30 min and 2 h = 75 min = "1 h"; longest = 2 h; one still waiting, 1 h 10 min so far.
    expect(text).toContain('| Reetu Sharma | 2 | 1 h | 2 h | 1 | 1 h |');
    expect(text).toContain('**Day by day**');
    expect(text).toContain('| 7 Dec 2026 | 2 | 2 | 1 | 1 | 0 | 1 of 2 (50%) | 1 |');
    expect(text).toContain('| 8 Dec 2026 | 1 | 1 | 0 | 1 | 0 | 0 of 1 (0%) | 2 |');
    expect(text).toContain('| 12 Dec 2026 | 1 | 1 | 0 | 0 | 1 | 0 of 1 (0%) | 0 |');
    expect(text).toContain('| 9 Dec 2026 | 0 | 0 | 0 | 0 | 0 | — | 0 |');
  });

  it('call report: too many calls for the detail leaves it out and says so', () => {
    const text = renderCallReport({ period: week, staff: null, team: null, kind: null, owned, made: [], calls: null, detail: { calls: [], attempts: [], perDay: true, cut: true }, now: NOW });
    expect(text).not.toContain('**Day by day**');
    expect(text).toContain('The delays and the day-by-day table are left out');
  });

  it('calls one by one: open and late in working time, or how it closed', () => {
    const call = (over: Partial<CallLine>): CallLine => ({ kind: 'payment', session_no: null, team: 'coordinator', owner_name: 'Reetu Sharma', client_name: 'Ravi Kumar', mobile_ending: '1200', status: 'open', outcome: null, first_due_at: at('2026-12-12T15:00:00'), due_at: at('2026-12-12T15:00:00'), closed_at: null, attempts: 0, last_attempt_at: null, last_choice: null, response: 'open_overdue', late_now: true, ...over });
    const text = renderCalls({
      period: null,
      filters: ['late right now'],
      totals: { n: 2, open: 1, late: 1, never_called: 1 },
      rows: [call({}), call({ kind: 'reminder', session_no: 3, team: 'crm', owner_name: 'Anushka Rao', status: 'closed', outcome: 'done', closed_at: at('2026-12-11T10:00:00'), attempts: 1, last_attempt_at: at('2026-12-11T10:00:00'), last_choice: 'confirmed', response: 'called_on_time', late_now: false })],
      page: 1,
      limit: 50,
      now: NOW,
    });
    expect(text).toContain('**2 calls**: 1 open (1 late right now), 1 closed. Never called at all: 1.');
    expect(text).toContain('| Payment call | Ravi Kumar (mobile ending 1200) | Reetu Sharma | 12 Dec 2026, 3:00 pm | Open · 1 h late |');
    expect(text).toContain('Reminder call · Session 3');
    expect(text).toContain('Closed 11 Dec 2026, 10:00 am');
    expect(renderCalls({ period: week, filters: [], totals: { n: 0, open: 0, late: 0, never_called: 0 }, rows: [], page: 1, limit: 50, now: NOW })).toContain('No call matches.');
  });

  it('calls made one by one: who, what was said, and whether it was in time', () => {
    const rows: AttemptLine[] = [
      { at: at('2026-12-09T15:00:00'), made_by_name: 'Reetu Sharma', kind: 'payment', session_no: null, team: 'coordinator', client_name: 'Ravi Kumar', mobile_ending: '1200', attempt_no: 3, choice: 'not_interested', reason: 'too_costly', follow_up_at: null, due_before: at('2026-12-09T16:00:00'), on_time: true },
      { at: at('2026-12-09T11:00:00'), made_by_name: 'Reetu Sharma', kind: 'assessment', session_no: null, team: 'coordinator', client_name: 'Asha Rao', mobile_ending: '4521', attempt_no: 1, choice: 'not_picked', reason: null, follow_up_at: at('2026-12-09T13:00:00'), due_before: at('2026-12-09T10:00:00'), on_time: false },
    ];
    const text = renderAttempts({ period: week, filters: ['Reetu Sharma'], totals: { n: 2, talked: 0, not_picked: 1, not_interested: 1, on_time: 1 }, rows, page: 1, limit: 50, now: NOW });
    expect(text).toContain('Ravi Kumar (mobile ending 1200)');
    expect(text).toContain('Not interested');
    expect(text).toContain('Too costly');
    expect(text).toContain('Not picked / Call later');
    expect(text).toContain('9 Dec 2026, 1:00 pm');
    expect(text).toContain('1 of 2 (50%)');
  });

  it('scorecard: one table per team, each person under their own', () => {
    const none: ScorecardData = { clients: [], crmClients: [], counsellorClients: [], journeys: [], assessmentMoney: [], packageMoneyBefore: [], packageMoneyAfter: [], calls: [], made: [], tasks: [], packages: [], crmSessions: [], presentations: [], sessions: [], became: [] };
    const data: ScorecardData = {
      ...none,
      clients: [{ staff_id: 'c1', n: 18 }],
      crmClients: [{ staff_id: 'm1', n: 4 }],
      counsellorClients: [{ staff_id: 'k1', n: 9 }],
      journeys: [{ staff_id: 'c1', tried: 10, paid: 6, completed: 4, booked: 3, presented: 2, packages: 1, not_interested: 1 }],
      assessmentMoney: [{ staff_id: 'c1', n: 6, paise: 2_100_000, manual: 1 }],
      packageMoneyBefore: [{ staff_id: 'c1', n: 1, paise: 1_000_000, manual: 1 }],
      packageMoneyAfter: [{ staff_id: 'm1', n: 2, paise: 1_500_000, manual: 2 }],
      calls: [{ staff_id: 'c1', on_time: 3, late: 1, never: 0, overdue: 0 }],
      made: [{ staff_id: 'c1', made: 9 }],
      tasks: [{ staff_id: 'c1', open: 5, late: 2 }],
      packages: [{ staff_id: 'm1', packages: 4, started: 1, with_balance: 3, remaining_paise: 6_000_000, need_money: 1, need_booking: 2, finished: 0 }],
      crmSessions: [{ staff_id: 'm1', booked: 6, done: 5 }],
      presentations: [{ staff_id: 'k1', slots: 3, done: 2, not_marked: 1, cancelled: 0, reschedules: 1 }],
      sessions: [{ staff_id: 'k1', slots: 6, done: 5, not_marked: 0, cancelled: 0, reschedules: 0 }],
      became: [{ staff_id: 'k1', presented: 2, became_package: 1 }],
    };
    const text = renderScorecard({ period: month, staff: [reetu, anushka, preeti], teams: ['coordinator', 'crm', 'counsellor'], data, now: NOW });
    expect(text).toContain('| Reetu Sharma | 18 | 10 | 6 | 4 | 3 | 2 | 1 | 1 | ₹31,000 | 2 | 9 | 3 of 4 (75%) | 5 (2 late) |');
    expect(text).toContain('| Anushka Rao | 4 | 4 | 1 | 6 | 5 | ₹15,000 | ₹60,000 on 3 | 1 | 2 | 0 | 0 | — | 0 |');
    expect(text).toContain('| Preeti Nair | 9 | 3 | 2 | 1 | 0 | 1 | 1 of 2 (50%) | 6 | 5 | 0 | 0 |');
    expect(renderScorecard({ period: month, staff: [], teams: ['crm'], data: none, now: NOW })).toContain('No coordinator, CRM person or counsellor matches.');
  });
});

describe('answers: money', () => {
  const pay = (over: Partial<PaymentLine>): PaymentLine => ({ kind: 'assessment', payment_time: at('2026-12-08T10:00:00'), client_name: 'Asha Rao', mobile_ending: '4521', paid_for: 'IA', amount_paise: 350_000, payment_state: 'paid', manual: false, method: 'upi', recorded_by_name: null, accounts_check: null, staff_name: 'Reetu Sharma', ...over });

  it('payments: the two kinds joined, newest first, one page at a time', () => {
    const a = [pay({}), pay({ payment_time: at('2026-12-06T10:00:00'), payment_state: 'failed' })];
    const b = [pay({ kind: 'package', payment_time: at('2026-12-09T10:00:00'), paid_for: 'Counselling package', amount_paise: 1_000_000, manual: true, method: 'bank_transfer', recorded_by_name: 'Reetu Sharma', accounts_check: 'pending' })];
    const merged = mergePayments(a, b, 0, 2);
    expect(merged.map((p) => p.kind)).toEqual(['package', 'assessment']);
    expect(mergePayments(a, b, 2, 2)).toHaveLength(1);
    const text = renderPayments({ period: week, filters: [], assessment: { n: 2, received: 1, received_paise: 350_000 }, pack: { n: 1, received: 1, received_paise: 1_000_000 }, rows: merged, page: 1, limit: 2, now: NOW });
    expect(text).toContain('₹13,500');
    expect(text).toContain('Manual · Bank transfer');
    expect(text).toContain('Razorpay');
    expect(text).toContain('Showing rows 1 to 2 of 3.');
    expect(text).not.toMatch(/pay_|order_|rzp/i);
  });

  it('payment summary: received money by kind and method, and how many tries became payments', () => {
    const m = (over: Partial<MoneyRow>): MoneyRow => ({ kind: 'assessment', payment_time: at('2026-12-08T10:00:00'), payment_state: 'paid', received: true, manual: false, method: 'upi', amount_paise: 350_000, paid_for: 'IA', staff_name: 'Reetu Sharma', ...over });
    const rows = [m({}), m({ paid_for: 'MA' }), m({ payment_state: 'failed', received: false }), m({ payment_state: 'refund_needed' }), m({ kind: 'package', paid_for: 'Package', amount_paise: 1_000_000, manual: true, method: 'bank_transfer', staff_name: 'Anushka Rao' })];
    const text = renderPaymentSummary({ period: month, every: null, rows, tried: { tried: 6, paid: 3 }, cut: false, now: NOW });
    expect(text).toContain('₹20,500'); // 3 × ₹3,500 (a refund needed is still received until refunded) + ₹10,000
    expect(text).toContain('₹10,000');
    expect(text).toContain('Refund needed');
    expect(text).toContain('Payment failed');
    expect(renderPaymentSummary({ period: month, every: 'week', rows, tried: { tried: 6, paid: 3 }, cut: false, now: NOW })).toContain('Week of 7 Dec 2026');
  });

  it('pending money: balances, part payments, refunds and the accounts check, each with its total', () => {
    const balance: BalanceRow = { client_name: 'Meena Shah', mobile_ending: '7788', crm_name: 'Anushka Rao', started_at: at('2026-12-02T10:00:00'), payment_plan: 'custom', total_paise: 3_150_000, paid_paise: 1_000_000, remaining_paise: 2_150_000, sessions_done: 1, sessions_total: 8, next_session_no: 2, needed_paise: 500_000, instalment_session: 2, instalment_paise: 1_500_000 };
    const line = (over: Partial<MoneyLine>): MoneyLine => ({ kind: 'assessment', payment_time: at('2026-12-05T10:00:00'), client_name: 'Ravi Kumar', mobile_ending: '1200', amount_paise: 350_000, manual: false, method: 'upi', recorded_by_name: null, staff_name: 'Reetu Sharma', ...over });
    const input = {
      show: 'all' as const,
      staff: null,
      startPaise: 1_000_000,
      totals: { balances: 1, balance_paise: 2_150_000, parts: 1, refunds: 1, refund_paise: 350_000, checks: 1, check_paise: 1_000_000 },
      balances: [balance],
      parts: [{ client_name: 'Sana Ali', mobile_ending: '3344', coordinator_name: 'Reetu Sharma', package_first_paid_at: at('2026-12-10T10:00:00'), package_paid_paise: 200_000, package_total_paise: 3_150_000 }],
      refunds: [line({})],
      checks: [line({ kind: 'package', amount_paise: 1_000_000, manual: true, method: 'bank_transfer', recorded_by_name: 'Anushka Rao', staff_name: 'Anushka Rao' })],
      now: NOW,
    };
    const text = renderPendingMoney(input);
    expect(text).toContain('**Started packages with a balance: 1 · ₹21,500 still to come**');
    expect(text).toContain('| Meena Shah (mobile ending 7788) | Anushka Rao | 2 Dec 2026 | ₹10,000 of ₹31,500 (custom plan) | ₹21,500 | 1 of 8 | ₹5,000 for Session 2 | ₹15,000 in total before Session 2 |');
    expect(text).toContain('**Part payments below the start amount (package not started yet): 1**');
    expect(text).toContain('| Sana Ali (mobile ending 3344) | Reetu Sharma | 10 Dec 2026 | ₹2,000 | ₹31,500 |');
    expect(text).toContain('**Refunds needed: 1 · ₹3,500**');
    expect(text).toContain('**Manual payments waiting for the accounts check: 1 · ₹10,000**');
    expect(text).toContain('Manual · Bank transfer');
    // One part alone.
    const only = renderPendingMoney({ ...input, show: 'refunds_needed' });
    expect(only).toContain('**Refunds needed: 1 · ₹3,500**');
    expect(only).not.toContain('Started packages with a balance');
    expect(only).not.toContain('accounts check: 1');
  });
});

describe('answers: presentations, packages and sessions', () => {
  it('presentations: the slot as the screens show it, and what became of it', () => {
    const p = (over: Partial<PresentationLine>): PresentationLine => ({ client_name: 'Asha Rao', mobile_ending: '4521', assessment_code: 'IA', counsellor_name: 'Preeti Nair', coordinator_name: 'Reetu Sharma', day: '2026-12-10', slot_from: '10:00:00', slot_to: '10:30:00', state: 'done', booked_at: at('2026-12-08T12:00:00'), booked_by_name: 'Reetu Sharma', done_at: at('2026-12-10T10:40:00'), done_by_name: 'Preeti Nair', cancelled_at: null, marked_by_admin: false, reschedules: 1, ...over });
    const text = renderPresentations({ period: week, filters: [], totals: { n: 3, upcoming: 0, done: 2, not_marked: 1, cancelled: 0, rescheduled: 1 }, rows: [p({}), p({ state: 'not_marked_done', done_at: null, done_by_name: null, reschedules: 0 }), p({ slot_from: null, slot_to: null, marked_by_admin: true, booked_by_name: null })], page: 1, limit: 50, now: NOW });
    expect(text).toContain('**3 presentations**: 0 upcoming, 2 done, 1 not marked done (the slot is over), 0 cancelled. Rescheduled at least once: 1.');
    expect(text).toContain('| Thu, 10 Dec 2026, 10:00–10:30 am | Asha Rao (mobile ending 4521) | IA | Preeti Nair | Reetu Sharma | Done 10 Dec 2026, 10:40 am · by Preeti Nair | 8 Dec 2026, 12:00 pm · by Reetu Sharma | 1 |');
    expect(text).toContain('| Not marked done |');
    expect(text).toContain('| Thu, 10 Dec 2026 | Asha Rao (mobile ending 4521) | IA | Preeti Nair | Reetu Sharma | Done 10 Dec 2026, 10:40 am · marked by admin |');
    expect(renderPresentations({ period: null, filters: ['upcoming'], totals: { n: 0, upcoming: 0, done: 0, not_marked: 0, cancelled: 0, rescheduled: 0 }, rows: [], page: 1, limit: 50, now: NOW })).toContain('No report presentation matches.');
  });

  it('packages: money, sessions, the next session and the open CRM call', () => {
    const k = (over: Partial<PackageLine>): PackageLine => ({ client_name: 'Meena Shah', mobile_ending: '7788', crm_name: 'Anushka Rao', coordinator_name: 'Reetu Sharma', started_at: at('2026-12-02T10:00:00'), payment_plan: 'standard', total_paise: 3_150_000, paid_paise: 1_000_000, remaining_paise: 2_150_000, sessions_total: 8, sessions_done: 1, booked_session_no: null, booked_day: null, booked_from: null, booked_to: null, booked_session_counsellor: null, next_session_no: 2, needed_paise: 500_000, open_call_kind: 'instalment', open_call_session_no: 2, open_call_shows_at: at('2026-12-11T10:00:00'), open_call_due_at: at('2026-12-12T12:00:00'), ...over });
    const totals: PackageTotals = { n: 3, total_paise: 9_450_000, paid_paise: 5_150_000, remaining_paise: 4_300_000, fully_paid: 1, session_booked: 1, needs_money: 1, needs_booking: 0, finished: 1 };
    const text = renderPackages({
      period: null,
      filters: [],
      totals,
      rows: [
        k({}),
        k({ client_name: 'Uma Das', mobile_ending: '0802', booked_session_no: 3, booked_day: '2026-12-15', booked_from: '14:00:00', booked_to: '14:30:00', booked_session_counsellor: 'Preeti Nair', next_session_no: 4, needed_paise: null, sessions_done: 2, open_call_kind: 'reminder', open_call_session_no: 3, open_call_shows_at: at('2026-12-15T09:00:00'), open_call_due_at: at('2026-12-15T11:00:00') }),
        k({ client_name: 'Tara Jain', mobile_ending: '0803', paid_paise: 3_150_000, remaining_paise: 0, sessions_done: 8, next_session_no: null, needed_paise: null, open_call_kind: null, open_call_session_no: null, open_call_shows_at: null, open_call_due_at: null }),
      ],
      page: 1,
      limit: 50,
      now: NOW,
    });
    expect(text).toContain('**3 packages** worth ₹94,500: ₹51,500 paid, ₹43,000 still to come. Fully paid: 1.');
    expect(text).toContain('| Meena Shah (mobile ending 7788) | Anushka Rao | 2 Dec 2026 | ₹10,000 of ₹31,500 | ₹21,500 | 1 of 8 | Session 2 not booked · ₹5,000 needed first | Instalment call · Session 2 · 4 h late |');
    expect(text).toContain('Session 3 · Tue, 15 Dec 2026, 2:00–2:30 pm · Preeti Nair | Reminder call · Session 3 · in My tasks from 15 Dec 2026, 9:00 am |');
    expect(text).toContain('| Fully paid | 8 of 8 | All completed | — |');
    expect(text).not.toContain('slot over');

    // A booked session whose slot has ended and that nobody marked done says so.
    const late = renderPackages({
      period: null,
      filters: [],
      totals,
      rows: [k({ booked_session_no: 2, booked_day: '2026-12-12', booked_from: '15:30:00', booked_to: '16:00:00', booked_session_counsellor: 'Preeti Nair' })],
      page: 1,
      limit: 50,
      now: NOW,
    });
    expect(late).toContain('Session 2 · Sat, 12 Dec 2026, 3:30–4:00 pm · Preeti Nair · slot over, not marked done |');
  });

  it('sessions: one row per session, never the notes', () => {
    const x: SessionLine = { client_name: 'Meena Shah', mobile_ending: '7788', session_no: 2, counsellor_name: 'Preeti Nair', crm_name: 'Anushka Rao', day: '2026-12-10', slot_from: '11:00:00', slot_to: '11:30:00', state: 'done', booked_at: at('2026-12-05T12:00:00'), booked_by_name: 'Anushka Rao', done_at: at('2026-12-10T11:35:00'), done_by_name: 'Preeti Nair', reschedules: 0 };
    const text = renderSessions({ period: week, filters: ['counsellor Preeti Nair'], totals: { n: 1, upcoming: 0, done: 1, not_marked: 0, rescheduled: 0 }, rows: [x], page: 1, limit: 50, now: NOW });
    expect(text).toContain('**1 session**: 0 upcoming, 1 done, 0 not marked done (the slot is over).');
    expect(text).toContain('| Thu, 10 Dec 2026, 11:00–11:30 am | Meena Shah (mobile ending 7788) | Session 2 | Preeti Nair | Anushka Rao | Done 10 Dec 2026, 11:35 am · by Preeti Nair | 5 Dec 2026, 12:00 pm · by Anushka Rao | 0 |');
  });

  it('session summary: per counsellor, how far packages get, and the usual gap', () => {
    const inPeriod: PeriodSession[] = [
      { counsellor_name: 'Preeti Nair', day: '2026-12-08', state: 'done', reschedules: 1 },
      { counsellor_name: 'Preeti Nair', day: '2026-12-12', state: 'upcoming', reschedules: 0 },
    ];
    const all: AnySession[] = [
      { package_id: 'a', session_no: 1, day: '2026-11-24', state: 'done' },
      { package_id: 'a', session_no: 2, day: '2026-12-01', state: 'done' },
      { package_id: 'a', session_no: 3, day: '2026-12-08', state: 'done' },
      { package_id: 'b', session_no: 1, day: '2026-12-03', state: 'done' },
      { package_id: 'b', session_no: 2, day: '2026-12-12', state: 'upcoming' },
    ];
    expect(sessionGaps(all)).toEqual([7, 7]);
    const text = renderSessionSummary({ period: week, every: 'day', staff: null, inPeriod, all, packages: { n: 4, finished: 0, most: 3 }, showProgress: true, cut: false, now: NOW });
    expect(text).toContain('**2 sessions in the period**: 1 done, 1 upcoming, 0 not marked done (the slot is over). Reschedules: 1.');
    expect(text).toContain('| Preeti Nair | 2 | 1 | 0 | 1 | 1 |');
    expect(text).toContain('| Session 1 | 2 | 50% | 0 |');
    expect(text).toContain('| Session 2 | 1 | 25% | 1 |');
    expect(text).toContain('| Session 3 | 1 | 25% | 0 |');
    expect(text).toContain('Usual gap between two sessions of a client: 7 days (the middle value of 2 pairs of done sessions).');
    const one = renderSessionSummary({ period: week, every: 'day', staff: preeti, inPeriod, all, packages: { n: 4, finished: 0, most: 3 }, showProgress: false, cut: false, now: NOW });
    expect(one).not.toContain('How far packages have got');
    expect(one).toContain('left out when one counsellor is named');
  });

  it('availability: free, booked and off per day, a column per counsellor', () => {
    const period: Period = nextDays(NOW, 3);
    const rows: DayRow[] = [
      { counsellor_id: 'k1', counsellor_name: 'Preeti Nair', day: '2026-12-12', slots_free: 12, slots_booked: 5, slots_off: 0 },
      { counsellor_id: 'k1', counsellor_name: 'Preeti Nair', day: '2026-12-14', slots_free: 0, slots_booked: 0, slots_off: 17 },
      { counsellor_id: 'k2', counsellor_name: 'Asha Verma', day: '2026-12-12', slots_free: 15, slots_booked: 0, slots_off: 2 },
      { counsellor_id: 'k2', counsellor_name: 'Asha Verma', day: '2026-12-14', slots_free: 17, slots_booked: 0, slots_off: 0 },
    ];
    const text = renderAvailability({ period, staff: null, rows, slotMinutes: 30, now: NOW });
    expect(text).toContain('**44 free slots**, 5 booked, 19 marked off (a slot is 30 minutes).');
    expect(text).toContain('| Preeti Nair | 12 | 5 | 17 | 29% | 1 |');
    expect(text).toContain('| Day | Asha Verma | Preeti Nair |');
    expect(text).toContain('| Sat, 12 Dec 2026 | 15 free · 0 booked · 2 off | 12 free · 5 booked |');
    expect(text).toContain('| Sun, 13 Dec 2026 | No slots | No slots |');
    expect(text).toContain('| Mon, 14 Dec 2026 | 17 free · 0 booked | Off |');
    expect(renderAvailability({ period, staff: null, rows: [], slotMinutes: 30, now: NOW })).toContain('No active counsellor has a slot in these days.');
  });
});
