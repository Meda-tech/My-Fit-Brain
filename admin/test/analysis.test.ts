import { describe, expect, it } from 'vitest';

import { addDays, dateOnly, dateTime, isDay, istDay, nowLabel, readyPeriod, resolvePeriod, weekMonday } from '../lib/analysis/dates';
import { clientLabel, matchStaff, moreNote, share, stageLabel, table, taskLabel, type StaffName } from '../lib/analysis/format';
import { renderCallReport, type OwnedRow } from '../lib/analysis/tools/get-call-report';
import { renderOpenTasks, type TaskRow } from '../lib/analysis/tools/get-open-tasks';
import { renderOverview, type OverviewNumbers } from '../lib/analysis/tools/get-overview';
import { renderPurchases, type PurchaseRow } from '../lib/analysis/tools/list-purchases';

// The pure parts of the analysis connector: dates, words, and how rows become an answer.

// Saturday, 12 December 2026, 4:10 pm in India.
const NOW = new Date('2026-12-12T10:40:00Z');

describe('dates (India time)', () => {
  it('reads the India date of a moment', () => {
    expect(istDay(new Date('2026-12-11T18:29:59Z'))).toBe('2026-12-11');
    expect(istDay(new Date('2026-12-11T18:30:00Z'))).toBe('2026-12-12'); // midnight in India
  });

  it('knows which dates exist', () => {
    expect(isDay('2026-12-04')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('4 Dec 2026')).toBe(false);
    expect(isDay(undefined)).toBe(false);
  });

  it('weeks run Monday to Sunday', () => {
    expect(weekMonday('2026-12-12')).toBe('2026-12-07'); // Saturday
    expect(weekMonday('2026-12-13')).toBe('2026-12-07'); // Sunday
    expect(weekMonday('2026-12-14')).toBe('2026-12-14'); // Monday
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('ready periods', () => {
    expect(readyPeriod('today', NOW)).toMatchObject({ from: '2026-12-12', to: '2026-12-12' });
    expect(readyPeriod('yesterday', NOW)).toMatchObject({ from: '2026-12-11', to: '2026-12-11' });
    expect(readyPeriod('this_week', NOW)).toMatchObject({ from: '2026-12-07', to: '2026-12-12' });
    expect(readyPeriod('last_week', NOW)).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    expect(readyPeriod('last_7_days', NOW)).toMatchObject({ from: '2026-12-06', to: '2026-12-12' });
    expect(readyPeriod('last_30_days', NOW)).toMatchObject({ from: '2026-11-13', to: '2026-12-12' });
    expect(readyPeriod('this_month', NOW)).toMatchObject({ from: '2026-12-01', to: '2026-12-12' });
    expect(readyPeriod('last_month', NOW)).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    expect(readyPeriod('last_month', new Date('2027-01-05T06:00:00Z'))).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
    expect(readyPeriod('all_time', NOW).to).toBe('2026-12-12');
  });

  it('a period is midnight to midnight in India, end not included', () => {
    const p = readyPeriod('today', NOW);
    expect(p.start).toBe('2026-12-11T18:30:00.000Z');
    expect(p.end).toBe('2026-12-12T18:30:00.000Z');
    expect(p.label).toBe('Today (12 Dec 2026)');
    expect(readyPeriod('last_7_days', NOW).label).toBe('Last 7 days (6 Dec 2026 to 12 Dec 2026)');
  });

  it('own dates win over a ready period', () => {
    const one = resolvePeriod({ period: 'last_month', from: '2026-12-04', to: '2026-12-04' }, NOW);
    expect(one).toMatchObject({ ok: true, period: { from: '2026-12-04', to: '2026-12-04', label: '4 Dec 2026' } });
    const open = resolvePeriod({ from: '2026-12-01' }, NOW);
    expect(open).toMatchObject({ ok: true, period: { from: '2026-12-01', to: '2026-12-12' } });
  });

  it('nothing given = the tool\'s own default', () => {
    expect(resolvePeriod({}, NOW)).toMatchObject({ ok: true, period: { from: '2026-12-06' } });
    expect(resolvePeriod({}, NOW, 'this_month')).toMatchObject({ ok: true, period: { from: '2026-12-01' } });
  });

  it('says what is wrong with a date in plain words', () => {
    const bad = (input: Parameters<typeof resolvePeriod>[0]) => {
      const r = resolvePeriod(input, NOW);
      return r.ok ? '' : r.error;
    };
    expect(bad({ from: '2026-13-40' })).toContain('"from" is not a date');
    expect(bad({ from: '2026-12-04', to: '04-12-2026' })).toContain('"to" is not a date');
    expect(bad({ to: '2026-12-04' })).toContain('Give "from" as well');
    expect(bad({ from: '2026-12-04', to: '2026-12-01' })).toBe('"to" is before "from".');
    expect(bad({ from: '2025-01-01', to: '2026-12-01' })).toContain('more than 366 days');
    expect(bad({ period: 'fortnight' })).toContain('"period" must be one of');
  });

  it('shows times the way the screens do: 12-hour, India time', () => {
    expect(dateTime('2026-12-04T10:40:00Z')).toBe('4 Dec 2026, 4:10 pm');
    expect(dateTime(null)).toBe('—');
    expect(dateOnly('2026-12-04T19:00:00Z')).toBe('5 Dec 2026'); // already the next day in India
    expect(nowLabel(NOW)).toBe('Sat, 12 Dec 2026, 4:10 pm (India time)');
  });
});

describe('words', () => {
  const team: StaffName[] = [
    { staff_id: '1', name: 'Reetu Sharma', role: 'coordinator', is_active: true },
    { staff_id: '2', name: 'Preeti', role: 'counsellor', is_active: true },
    { staff_id: '3', name: 'Anushka', role: 'crm', is_active: true },
    { staff_id: '4', name: 'Reetu Old', role: 'coordinator', is_active: false },
    { staff_id: '5', name: 'Anu', role: 'crm', is_active: true },
  ];

  it('finds a staff member by a part of the name, active staff first', () => {
    expect(matchStaff(team, 'reetu')).toMatchObject({ ok: true, staff: { staff_id: '1' } });
    expect(matchStaff(team, '  PREETI ')).toMatchObject({ ok: true, staff: { staff_id: '2' } });
    expect(matchStaff(team, 'Reetu Old')).toMatchObject({ ok: true, staff: { staff_id: '4' } });
  });

  it('the whole name wins over a part of another name', () => {
    expect(matchStaff(team, 'anu')).toMatchObject({ ok: true, staff: { staff_id: '5' } });
  });

  it('nobody or more than one: says who is in the team', () => {
    const none = matchStaff(team, 'Rahul');
    expect(none.ok).toBe(false);
    expect(none.ok ? '' : none.error).toContain('No staff member is called "Rahul". The team: Reetu Sharma (Coordinator)');
    const many = matchStaff(team, 'e');
    expect(many.ok ? '' : many.error).toContain('More than one staff member matches');
  });

  it('a client is a name and the last 4 digits, never more', () => {
    expect(clientLabel('Asha Rao', '4521')).toBe('Asha Rao (mobile ending 4521)');
    expect(clientLabel(null, '4521')).toBe('Not registered (mobile ending 4521)');
    expect(clientLabel('  ', null)).toBe('Not registered');
  });

  it('names tasks and stages as the screens do', () => {
    expect(taskLabel('payment', null, 'coordinator')).toBe('Payment call');
    expect(taskLabel('reminder', 3, 'crm')).toBe('Reminder call · Session 3');
    expect(taskLabel('welcome', 1, 'crm')).toBe('Welcome call');
    expect(taskLabel('presentation', null, 'counsellor')).toBe('Report presentation');
    expect(taskLabel('session', 2, 'counsellor')).toBe('Session 2');
    expect(stageLabel('package_started')).toBe('Package started – with CRM');
    expect(stageLabel('none')).toBe('Refunded or cancelled');
  });

  it('small text helpers', () => {
    expect(share(3, 4)).toBe('3 of 4 (75%)');
    expect(share(0, 0)).toBe('0 of 0');
    expect(table(['A', 'B'], [['x | y', null]])).toBe('| A | B |\n| --- | --- |\n| x / y | — |');
    expect(moreNote(5, 5)).toBeNull();
    expect(moreNote(5, 9, 'one person')).toContain('first 5 of 9');
  });
});

describe('answers', () => {
  const period = readyPeriod('last_7_days', NOW);
  const reetu: StaffName = { staff_id: '1', name: 'Reetu Sharma', role: 'coordinator', is_active: true };

  it('call report: on time is counted among the calls that needed a call', () => {
    const owned: OwnedRow[] = [
      { owner_id: '1', owner_name: 'Reetu Sharma', team: 'coordinator', given: 14, due: 12, on_time: 6, late: 2, never: 1, overdue: 1, client_first: 2, not_due: 0 },
    ];
    const text = renderCallReport({
      period,
      staff: reetu,
      team: null,
      kind: null,
      owned,
      made: [{ made_by_id: '1', made_by_name: 'Reetu Sharma', made: 9, talked: 4, not_picked: 5, not_interested: 0, on_time: 7 }],
      calls: [
        {
          kind: 'payment', session_no: null, team: 'coordinator', client_name: null, mobile_ending: '4521',
          first_due_at: new Date('2026-12-08T06:00:00Z'), first_attempt_at: new Date('2026-12-08T05:30:00Z'), attempts: 2, response: 'called_on_time', total: 1,
        },
      ],
      now: NOW,
    });
    expect(text).toContain('**Calls** · Last 7 days (6 Dec 2026 to 12 Dec 2026) · Reetu Sharma (Coordinator)');
    expect(text).toContain('**Called on time: 6 of 10 (60%)**'); // 2 "client did the step first" are not counted
    expect(text).toContain('| Reetu Sharma | Coordinators | 14 | 12 | 6 | 2 | 1 | 1 | 2 | 6 of 10 (60%) |');
    expect(text).not.toContain('Not due yet |'); // the column appears only when something is not due yet
    expect(text).toContain('| Reetu Sharma | 9 | 4 | 5 | 0 | 7 of 9 (78%) |');
    expect(text).toContain('| Payment call | Not registered (mobile ending 4521) | 8 Dec 2026, 11:30 am | 8 Dec 2026, 11:00 am | Called on time | 2 |');
  });

  it('call report: nothing in the period', () => {
    const text = renderCallReport({ period, staff: null, team: 'crm', kind: null, owned: [], made: [], calls: null, now: NOW });
    expect(text).toContain('· CRM');
    expect(text).toContain('No calls were given, became due or were made in this period.');
  });

  it('open tasks: late is counted in working time, most late first', () => {
    const base = { owner_id: '1', owner_name: 'Reetu Sharma', mobile_ending: '4521', last_call_at: null, last_call_choice: null };
    const rows: TaskRow[] = [
      // Due Saturday 3:40 pm, asked Saturday 4:10 pm: 30 working minutes late.
      { ...base, team: 'coordinator', kind: 'payment', session_no: null, client_name: 'Asha Rao', due_at: new Date('2026-12-12T10:10:00Z'), calls_made: 0 },
      // Due Thursday 4:10 pm: 2 working days late.
      { ...base, team: 'coordinator', kind: 'booking', session_no: null, client_name: 'Meera', due_at: new Date('2026-12-10T10:40:00Z'), calls_made: 2, last_call_at: new Date('2026-12-11T05:30:00Z'), last_call_choice: 'not_picked' },
      // Due later today: not late.
      { ...base, team: 'coordinator', kind: 'assessment', session_no: null, client_name: 'Kavya', due_at: new Date('2026-12-12T11:30:00Z'), calls_made: 0 },
      // A session whose slot is over and nobody marked done; no owner on another task.
      { ...base, owner_id: '2', owner_name: 'Preeti', team: 'counsellor', kind: 'session', session_no: 3, client_name: 'Asha Rao', due_at: new Date('2026-12-12T06:00:00Z'), calls_made: 0 },
      { ...base, owner_id: null, owner_name: null, team: 'crm', kind: 'welcome', session_no: null, client_name: 'Kavya', due_at: new Date('2026-12-14T06:00:00Z'), calls_made: 0 },
    ];
    const text = renderOpenTasks({ rows, show: 'late', limit: 50, staff: null, team: null, now: NOW });
    expect(text).toContain('**5 open tasks, 3 late.**');
    expect(text).toContain('| Reetu Sharma | Coordinators | 3 | 2 | 2 working days |');
    expect(text).toContain('| Not assigned yet | CRM | 1 | 0 | — |');
    const late = text.slice(text.indexOf('**Late tasks**'));
    expect(late.indexOf('Booking call')).toBeLessThan(late.indexOf('Session 3'));
    expect(late.indexOf('Session 3')).toBeLessThan(late.indexOf('Payment call'));
    expect(late).toContain('| Booking call | Reetu Sharma | Meera (mobile ending 4521) | 10 Dec 2026, 4:10 pm | 2 working days late | 2 calls made · last: Not picked / Call later, 11 Dec 2026, 11:00 am |');
    expect(late).toContain('| Payment call | Reetu Sharma | Asha Rao (mobile ending 4521) | 12 Dec 2026, 3:40 pm | 30 min late | No call made yet |');
    expect(late).toContain('| Session 3 | Preeti | Asha Rao (mobile ending 4521) | 12 Dec 2026, 11:30 am | 4 h late | Not marked done |');
    expect(late).not.toContain('Assessment call'); // not late, so not in the late list

    const all = renderOpenTasks({ rows, show: 'all', limit: 2, staff: null, team: null, now: NOW });
    expect(all).toContain('Showing the first 2 of 5');
  });

  it('open tasks: none', () => {
    expect(renderOpenTasks({ rows: [], show: 'late', limit: 50, staff: reetu, team: null, now: NOW })).toContain('No open tasks.');
  });

  it('overview: Not interested is counted apart from the stages', () => {
    const numbers: OverviewNumbers = {
      people_new: 10, people_new_registered: 6, registered: 7, tries: 12, tries_people: 9, assessment_paid: 5, assessment_paise: 1750000,
      package_paid: 2, package_paise: 2000000, completed: 4, presentations_booked: 3, presentations_done: 2, packages_started: 1,
      sessions_done: 3, not_interested: 2, under_18: 0, calls_made: 20, calls_on_time: 15,
    };
    const text = renderOverview(
      period,
      numbers,
      [
        { stage_now: 'payment', not_interested_at: null, n: 3 },
        { stage_now: 'payment', not_interested_at: 'payment', n: 1 },
        { stage_now: 'package_call', not_interested_at: 'package', n: 1 },
        { stage_now: 'package_started', not_interested_at: null, n: 4 },
      ],
      [
        { team: 'coordinator', open: 6, late: 2 },
        { team: 'crm', open: 3, late: 0 },
      ],
      NOW,
    );
    expect(text).toContain('| People who came for the first time | 10 (6 registered so far) |');
    expect(text).toContain('| Assessment payments received | 5 · ₹17,500 |');
    expect(text).toContain('| Money received in total | ₹37,500 |');
    expect(text).toContain('| Calls made by the team | 20 · on time: 15 of 20 (75%) |');
    expect(text).toContain('| Payment | 3 |');
    expect(text).toContain('| Package started – with CRM | 4 |');
    expect(text).toContain('| Not interested | 2 |');
    expect(text).not.toContain('| Package call |');
    expect(text).toContain('Not interested was marked at: Payment call 1, Package call 1.');
    expect(text).toContain('**Open tasks right now**: 9, of them 2 late. Coordinators 6 (2 late) · CRM 3 (0 late).');
  });

  it('purchases: totals cover everything, the list may be cut short', () => {
    const rows: PurchaseRow[] = [
      {
        client_name: 'Asha Rao', mobile_ending: '4521', assessment_code: 'IA', status: 'paid', amount_paise: 350000, coordinator_name: 'Reetu Sharma',
        first_tried_at: new Date('2026-12-08T05:00:00Z'), paid_at: new Date('2026-12-09T05:00:00Z'), tries: 2, stage_now: 'presentation_booking', not_interested_at: null,
      },
      {
        client_name: null, mobile_ending: '9890', assessment_code: 'MA', status: 'not_paid', amount_paise: 350000, coordinator_name: null,
        first_tried_at: new Date('2026-12-07T05:00:00Z'), paid_at: null, tries: 3, stage_now: 'payment', not_interested_at: 'payment',
      },
    ];
    const text = renderPurchases({
      period,
      filters: ['coordinator: Reetu Sharma'],
      totals: [
        { status: 'paid', n: 4, paise: 1400000, not_interested: 0 },
        { status: 'not_paid', n: 3, paise: 1050000, not_interested: 1 },
      ],
      rows,
      page: 1,
      limit: 2,
      now: NOW,
    });
    expect(text).toContain('· coordinator: Reetu Sharma');
    expect(text).toContain('**7 rows**: 4 paid (₹14,000), 3 not paid. Marked Not interested: 1.');
    expect(text).toContain('| 9 Dec 2026 | Asha Rao (mobile ending 4521) | IA | Paid | Presentation booking | 2 | Reetu Sharma |');
    expect(text).toContain('| 7 Dec 2026 | Not registered (mobile ending 9890) | MA | Not paid | Not interested (at the Payment call) | 3 | Not assigned yet |');
    expect(text).toContain('Showing rows 1 to 2 of 7. For the next rows ask again with "page": 2 (same inputs).');
    expect(text).not.toMatch(/Intimacy|Mind Assessment/); // next to a client, an assessment is only its code
  });

  it('purchases: nothing matches', () => {
    expect(renderPurchases({ period, filters: [], totals: [], rows: [], now: NOW })).toContain('No purchases or tries match.');
  });
});
