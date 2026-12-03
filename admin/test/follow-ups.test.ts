import { describe, expect, it } from 'vitest';
import {
  FOLLOW_SHOWS,
  FOLLOW_SHOW_LABELS,
  FOLLOW_TEAMS,
  FOLLOW_TEAM_LABELS,
  FOLLOW_JOURNEY_TITLES,
  followClientName,
  followContext,
  followJourneyKind,
  followKindLabel,
  followPhoneEnd,
  followPeople,
  followStatus,
  followTotals,
  followUpsHref,
  initials,
  isFollowShow,
  isFollowTeam,
  lateLevel,
  lateSpan,
  lateSpanParts,
  lateText,
  unassignedKey,
  workingMinutesBetween,
  type FollowStaff,
  type FollowTask,
} from '../lib/follow-ups';
import { addWorkingHours } from '../lib/calls';
import { ROLE_LABELS, TEAM_ROLES, limitedHome } from '../lib/roles';
import { canViewFollowUps } from '../lib/services/follow-ups';
import { canViewPurchases } from '../lib/services/purchases';
import { canViewPayments } from '../lib/services/payments';
import { canViewReports } from '../lib/services/attempts';
import { canViewCrm } from '../lib/services/crm';
import { canViewQuestionnaires } from '../lib/services/questionnaires';
import { canViewPresentations } from '../lib/services/presentations';
import { canViewSessions } from '../lib/services/sessions';
import { canManageAvailability } from '../lib/services/availability';
import { canAddPackagePayments } from '../lib/services/packages';

const ist = (s: string) => new Date(`${s}+05:30`);

// Thu 3 Dec 2026, 3:00 pm India time.
const NOW = ist('2026-12-03T15:00:00');

const task = (over: Partial<FollowTask>): FollowTask => ({
  id: 'call:1',
  team: 'coordinator',
  kind: 'payment',
  session_no: null,
  owner_id: 'reetu',
  owner_name: 'Reetu',
  client_name: 'Asha Test',
  phone_end: '4521',
  purchase_id: 'p1',
  due_at: ist('2026-12-03T13:00:00').toISOString(),
  slot: null,
  calls_made: 0,
  last_call_at: null,
  last_call_choice: null,
  ...over,
});

describe('the PC role', () => {
  it('is a team role with one page', () => {
    expect(TEAM_ROLES).toContain('pc');
    expect(ROLE_LABELS.pc).toBe('Process Coordinator');
    expect(limitedHome('pc')).toBe('/follow-ups');
    expect(limitedHome('crm')).toBe('/crm');
    expect(limitedHome('coordinator')).toBeNull();
    expect(limitedHome('counsellor')).toBeNull();
    expect(limitedHome('super_admin')).toBeNull();
  });

  it('opens Team follow-ups and nothing else', () => {
    expect(canViewFollowUps('pc')).toBe(true);
    expect(canViewFollowUps('super_admin')).toBe(true);
    for (const role of ['coordinator', 'counsellor', 'crm']) expect(canViewFollowUps(role)).toBe(false);
    for (const can of [
      canViewPurchases,
      canViewPayments,
      canViewReports,
      canViewCrm,
      canViewQuestionnaires,
      canViewPresentations,
      canViewSessions,
      canManageAvailability,
      canAddPackagePayments,
    ]) {
      expect(can('pc')).toBe(false);
    }
  });
});

describe('working minutes between two moments', () => {
  it('counts only Mon–Sat 9:00–18:00 India time', () => {
    expect(workingMinutesBetween(ist('2026-12-03T13:00:00'), ist('2026-12-03T15:00:00'))).toBe(120);
    // Sat 5:50 pm → Mon 9:10 am: 10 minutes on Saturday, Sunday off, 10 minutes on Monday.
    expect(workingMinutesBetween(ist('2026-12-05T17:50:00'), ist('2026-12-07T09:10:00'))).toBe(20);
    // A whole Sunday.
    expect(workingMinutesBetween(ist('2026-12-06T08:00:00'), ist('2026-12-06T22:00:00'))).toBe(0);
    // After closing until before opening.
    expect(workingMinutesBetween(ist('2026-12-03T19:00:00'), ist('2026-12-04T08:30:00'))).toBe(0);
    // Thu 3:00 pm → Fri 3:00 pm = one working day.
    expect(workingMinutesBetween(ist('2026-12-03T15:00:00'), ist('2026-12-04T15:00:00'))).toBe(540);
  });

  it('is 0 when the end is not after the start', () => {
    expect(workingMinutesBetween(NOW, NOW)).toBe(0);
    expect(workingMinutesBetween(NOW, ist('2026-12-03T14:00:00'))).toBe(0);
  });

  it('agrees with addWorkingHours (the database rule)', () => {
    for (const start of ['2026-12-03T15:00:00', '2026-12-04T17:30:00', '2026-12-05T17:59:00', '2026-12-06T12:00:00']) {
      for (const hours of [1, 2, 9, 18, 27]) {
        const from = addWorkingHours(ist(start), 0); // the next working moment
        expect(workingMinutesBetween(from, addWorkingHours(ist(start), hours))).toBe(hours * 60);
      }
    }
  });
});

describe('late or not, and how late', () => {
  it('late once the due time has passed; today and upcoming by the India date', () => {
    expect(followStatus(ist('2026-12-03T14:59:00').toISOString(), NOW)).toBe('late');
    expect(followStatus(ist('2026-12-03T15:00:00').toISOString(), NOW)).toBe('today');
    expect(followStatus(ist('2026-12-03T23:30:00').toISOString(), NOW)).toBe('today');
    expect(followStatus(ist('2026-12-04T00:10:00').toISOString(), NOW)).toBe('upcoming');
  });

  it('words', () => {
    expect(lateText(0)).toBe('Just late');
    expect(lateText(25)).toBe('25 min late');
    expect(lateText(60)).toBe('1 h late');
    expect(lateText(200)).toBe('3 h late');
    expect(lateText(540)).toBe('1 working day late');
    expect(lateText(1100)).toBe('2 working days late');
    expect(lateSpan(200)).toBe('3 h');
    expect(lateSpan(1100)).toBe('2 working days');
    expect(lateSpan(0)).toBe('Just now');
    expect(lateSpanParts(25)).toEqual({ value: '25', unit: 'min' });
    expect(lateSpanParts(200)).toEqual({ value: '3', unit: 'h' });
    expect(lateSpanParts(540)).toEqual({ value: '1', unit: 'working day' });
    expect(lateSpanParts(1100)).toEqual({ value: '2', unit: 'working days' });
    expect(lateSpanParts(0)).toEqual({ value: 'Just now', unit: '' });
  });

  it('levels: under 2 working hours, within a working day, a working day or more', () => {
    expect(lateLevel(0)).toBe(1);
    expect(lateLevel(119)).toBe(1);
    expect(lateLevel(120)).toBe(2);
    expect(lateLevel(539)).toBe(2);
    expect(lateLevel(540)).toBe(3);
  });
});

describe('the words of a task', () => {
  it('names', () => {
    expect(followKindLabel(task({}))).toBe('Payment call');
    expect(followKindLabel(task({ kind: 'pending_payment' }))).toBe('Pending payment call');
    expect(followKindLabel(task({ team: 'crm', kind: 'reminder', session_no: 3 }))).toBe('Reminder call · Session 3');
    expect(followKindLabel(task({ team: 'crm', kind: 'welcome', session_no: 1 }))).toBe('Welcome call');
    expect(followKindLabel(task({ team: 'counsellor', kind: 'presentation' }))).toBe('Report presentation');
    expect(followKindLabel(task({ team: 'counsellor', kind: 'session', session_no: 4 }))).toBe('Session 4');
  });

  it('context: call attempts so far, or the slot', () => {
    expect(followContext(task({}))).toBe('No call made yet');
    expect(
      followContext(task({ calls_made: 2, last_call_at: ist('2026-12-02T16:10:00').toISOString(), last_call_choice: 'not_picked' }))
    ).toBe('2 calls made · last: Not picked / Call later, 2 Dec, 4:10 pm');
    expect(followContext(task({ calls_made: 1, last_call_at: ist('2026-12-03T10:05:00').toISOString(), last_call_choice: 'talked' }))).toBe(
      '1 call made · last: Talked to client, 3 Dec, 10:05 am'
    );
    expect(followContext(task({ team: 'counsellor', kind: 'session', session_no: 2, slot: 'Thu, 3 Dec 2026, 10:00–10:30 am' }))).toBe(
      'Thu, 3 Dec 2026, 10:00–10:30 am · not marked done'
    );
  });

  it('initials', () => {
    expect(initials('Reetu Mehta')).toBe('RM');
    expect(initials('Preeti')).toBe('P');
    expect(initials('  ')).toBe('?');
  });
});

describe('the client and the journey of a task', () => {
  it('shows the name and only the last 4 digits of the number', () => {
    expect(followClientName(task({}))).toBe('Asha Test');
    expect(followClientName(task({ client_name: null }))).toBe('Not registered yet');
    expect(followPhoneEnd(task({}))).toBe('Mobile ending 4521');
    expect(followPhoneEnd(task({ phone_end: null }))).toBeNull();
  });

  it("a coordinator's call or a report presentation opens the assessment journey; a CRM call or a session the package journey", () => {
    for (const kind of ['payment', 'assessment', 'booking', 'package', 'pending_payment'] as const) {
      expect(followJourneyKind(task({ kind }))).toBe('assessment');
    }
    expect(followJourneyKind(task({ team: 'counsellor', kind: 'presentation' }))).toBe('assessment');
    expect(followJourneyKind(task({ team: 'counsellor', kind: 'session', session_no: 2 }))).toBe('package');
    for (const kind of ['welcome', 'reminder', 'session_booking', 'instalment'] as const) {
      expect(followJourneyKind(task({ team: 'crm', kind, session_no: 1 }))).toBe('package');
    }
    expect(FOLLOW_JOURNEY_TITLES).toEqual({ assessment: 'Assessment journey', package: 'Package journey' });
  });
});

describe('who has what', () => {
  const staff: FollowStaff[] = [
    { id: 'anushka', full_name: 'Anushka', team: 'crm' },
    { id: 'preeti', full_name: 'Preeti', team: 'counsellor' },
    { id: 'reetu', full_name: 'Reetu', team: 'coordinator' },
  ];
  const tasks: FollowTask[] = [
    task({ id: 'call:1', due_at: ist('2026-12-03T13:00:00').toISOString() }), // Reetu, 2 h late
    task({ id: 'call:2', kind: 'assessment', due_at: ist('2026-12-02T10:00:00').toISOString() }), // Reetu, 14 h late
    task({ id: 'call:3', kind: 'booking', due_at: ist('2026-12-03T17:00:00').toISOString() }), // Reetu, due today
    task({ id: 'call:4', team: 'crm', kind: 'welcome', session_no: 1, owner_id: 'anushka', owner_name: 'Anushka', due_at: ist('2026-12-04T11:00:00').toISOString() }),
    task({ id: 'session:1', team: 'counsellor', kind: 'session', session_no: 2, owner_id: 'gone', owner_name: 'Old Counsellor', due_at: ist('2026-12-03T14:30:00').toISOString() }),
    task({ id: 'call:5', team: 'crm', kind: 'instalment', session_no: 2, owner_id: null, owner_name: null, due_at: ist('2026-12-03T12:00:00').toISOString() }),
  ];
  const people = followPeople(tasks, staff, NOW);

  it('lists every active team member, most late first; the ones with nothing late stay in the list', () => {
    expect(people.map((p) => p.key)).toEqual(['reetu', unassignedKey('crm'), 'gone', 'anushka', 'preeti']);
    const reetu = people[0];
    expect([reetu.late, reetu.today, reetu.upcoming]).toEqual([2, 1, 0]);
    expect(reetu.worst_minutes).toBe(840); // Wed 10:00 am → Thu 3:00 pm = 8 h + 6 h
    // Late first, the longest late on top, then what is due today.
    expect(reetu.rows.map((r) => r.id)).toEqual(['call:2', 'call:1', 'call:3']);
    expect(people.find((p) => p.key === 'preeti')).toMatchObject({ late: 0, today: 0, upcoming: 0, rows: [] });
    expect(people.find((p) => p.key === 'anushka')).toMatchObject({ late: 0, upcoming: 1 });
  });

  it('keeps tasks without an owner and tasks of someone no longer active', () => {
    expect(people.find((p) => p.key === unassignedKey('crm'))).toMatchObject({ name: 'Not assigned yet', assigned: false, late: 1 });
    expect(people.find((p) => p.key === 'gone')).toMatchObject({ name: 'Old Counsellor', team: 'counsellor', assigned: true, late: 1 });
  });

  it('totals', () => {
    const totals = followTotals(people);
    expect(totals).toMatchObject({ late: 4, today: 1, upcoming: 1, people_late: 2, people: 4 });
    expect(totals.worst?.id).toBe('call:2');
    expect(followTotals(followPeople([], staff, NOW))).toMatchObject({ late: 0, today: 0, people_late: 0, people: 3, worst: null });
  });

  it('one team only', () => {
    const crm = people.filter((p) => p.team === 'crm');
    expect(followTotals(crm)).toMatchObject({ late: 1, upcoming: 1, people_late: 0, people: 1 });
  });
});

describe('filters', () => {
  it('labels and guards', () => {
    expect(FOLLOW_TEAMS.map((t) => FOLLOW_TEAM_LABELS[t])).toEqual(['Coordinators', 'CRM', 'Counsellors']);
    expect(FOLLOW_SHOWS.map((s) => FOLLOW_SHOW_LABELS[s])).toEqual(['Late', 'Due today', 'Upcoming', 'All open']);
    expect(isFollowTeam('crm')).toBe(true);
    expect(isFollowTeam('pc')).toBe(false);
    expect(isFollowShow('today')).toBe(true);
    expect(isFollowShow('x')).toBe(false);
  });

  it('addresses leave the defaults out', () => {
    expect(followUpsHref({})).toBe('/follow-ups');
    expect(followUpsHref({ show: 'late' })).toBe('/follow-ups');
    expect(followUpsHref({ team: 'crm', show: 'today', person: 'abc' })).toBe('/follow-ups?team=crm&show=today&person=abc');
    expect(followUpsHref({ open: 'call:1' })).toBe('/follow-ups?open=call%3A1');
  });
});
