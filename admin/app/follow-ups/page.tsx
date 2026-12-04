import Link from 'next/link';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { AlarmClock, CalendarClock, Check, CheckCircle2, ChevronRight, Hourglass, Users, X, type LucideIcon } from 'lucide-react';
import { requireStaff } from '../../lib/auth';
import { AdminShell } from '../../components/AdminShell';
import { PageHeader } from '../../components/PageHeader';
import { Card, cn } from '../../components/brand';
import { AutoRefresh } from '../../components/follow-ups/AutoRefresh';
import { FollowDueBadge, FollowJourneyPanel } from '../../components/follow-ups/FollowJourneyPanel';
import { dueLabel } from '../../lib/calls';
import {
  FOLLOW_ROLE_LABELS,
  FOLLOW_SHOWS,
  FOLLOW_SHOW_LABELS,
  FOLLOW_TEAMS,
  FOLLOW_TEAM_LABELS,
  followClientName,
  followContext,
  followKindLabel,
  followPeople,
  followTotals,
  followUpsHref,
  initials,
  isFollowShow,
  isFollowTeam,
  lateSpan,
  lateSpanParts,
  type FollowPerson,
  type FollowRow,
  type FollowShow,
  type FollowTeam,
} from '../../lib/follow-ups';
import { canViewFollowUps, followUpJourney, listFollowUps } from '../../lib/services/follow-ups';
import { syncCalls } from '../../lib/services/purchases';

export const dynamic = 'force-dynamic';

// Team follow-ups (owner, 2026-12-03): the process coordinator's one page; super admins see it too. READ ONLY: nothing
// to type or save. It answers "who is late, with what, and by how much" so the PC can call that person:
//   1. four numbers (late now · people with late tasks · longest late · due today);
//   2. the team, most late first (also the people who are on time); a name shows only that person's tasks;
//   3. the tasks, grouped by person: Late (default) · Due today · Upcoming · All open. A task opens the client's
//      journey in a right-side panel (?open=<task>), read only: the assessment purchase journey for a coordinator's call
//      or a report presentation, the package journey for a CRM call or a session.
// Of a client only the name and the last 4 digits of the number show (owner, 2026-12-03).
// "Late" is counted in working time (Mon–Sat, 9 am–6 pm), like every due time in the system.
export default async function FollowUpsPage({
  searchParams,
}: {
  searchParams: Promise<{ team?: string; show?: string; person?: string; open?: string }>;
}) {
  const { profile } = await requireStaff();
  if (!canViewFollowUps(profile.role)) redirect('/dashboard');
  const sp = await searchParams;

  // The 30-minute rule for Payment calls runs after the page is sent (as on My tasks): a call that reaches its
  // 30 minutes shows on the next refresh, a minute later.
  after(syncCalls);
  // The list, and the journey of the task that is open (only a task in this person's own list opens).
  const [{ tasks, staff }, journey] = await Promise.all([
    listFollowUps(),
    sp.open && /^(call|presentation|session):[0-9a-f-]{36}$/i.test(sp.open) ? followUpJourney(sp.open) : Promise.resolve(null),
  ]);

  const now = new Date();
  const everyone = followPeople(tasks, staff, now);
  const team: FollowTeam | '' = isFollowTeam(sp.team) ? sp.team : '';
  const show: FollowShow = isFollowShow(sp.show) ? sp.show : 'late';
  const people = team ? everyone.filter((p) => p.team === team) : everyone;
  const person = people.find((p) => p.key === sp.person) ?? null;

  const totals = followTotals(people);
  const selection = person ? [person] : people;
  const selected = followTotals(selection);
  const showCounts: Record<FollowShow, number> = {
    late: selected.late,
    today: selected.today,
    upcoming: selected.upcoming,
    all: selected.late + selected.today + selected.upcoming,
  };
  const groups = selection
    .map((p) => ({ p, rows: p.rows.filter((r) => show === 'all' || r.status === show) }))
    .filter((g) => g.rows.length > 0);
  const maxLate = Math.max(1, ...people.map((p) => p.late));
  const worstOwner = totals.worst ? everyone.find((p) => p.rows.some((r) => r.id === totals.worst?.id)) ?? null : null;
  const worstSpan = totals.worst ? lateSpanParts(totals.worst.late_minutes) : null;
  const updated = now.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <PageHeader
        title="Team follow-ups"
        description="Who has late tasks right now, and by how much. Nothing to fill in here: call the person and ask."
        actions={<AutoRefresh at={updated} />}
      />

      {/* 1. The four numbers */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Tile
          icon={AlarmClock}
          label="Late now"
          value={String(totals.late)}
          note={totals.late > 0 ? `${totals.late === 1 ? 'task' : 'tasks'} past the due time` : 'Everyone is on time'}
          alert={totals.late > 0}
        />
        <Tile
          icon={Users}
          label="People late"
          value={String(totals.people_late)}
          unit={`of ${totals.people}`}
          note={team ? FOLLOW_TEAM_LABELS[team] : 'Coordinators, CRM and counsellors'}
          alert={totals.people_late > 0}
        />
        <Tile
          icon={Hourglass}
          label="Longest late"
          value={worstSpan ? worstSpan.value : 'None'}
          unit={worstSpan?.unit || undefined}
          note={totals.worst ? `${worstOwner?.name ?? 'Not assigned yet'} · ${followKindLabel(totals.worst)}` : 'Nothing is late'}
          alert={!!totals.worst}
          words={!worstSpan || !worstSpan.unit}
        />
        <Tile icon={CalendarClock} label="Due today" value={String(totals.today)} note="still on time" />
      </div>

      {/* The team switch (which part of the team): underlined tabs, so it never looks like the "Show" filter below.
          The number next to a team is its late tasks, with the late icon. */}
      <nav aria-label="Team" className="-mx-4 mb-5 flex overflow-x-auto border-b border-sand px-2 sm:mx-0 sm:gap-1 sm:px-0">
        {(['', ...FOLLOW_TEAMS] as const).map((t) => {
          const late = everyone.filter((p) => !t || p.team === t).reduce((n, p) => n + p.late, 0);
          const current = t === team;
          return (
            <Link
              key={t || 'all'}
              href={followUpsHref({ team: t, show })}
              scroll={false}
              aria-current={current ? 'page' : undefined}
              className={cn(
                '-mb-px flex min-h-12 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-[3px] px-2.5 text-[14px] font-semibold sm:gap-2 sm:px-4 sm:text-[15px]',
                current ? 'border-teal text-teal' : 'border-transparent text-ink-soft hover:border-sand hover:text-teal'
              )}
            >
              {t ? (
                FOLLOW_TEAM_LABELS[t]
              ) : (
                <>
                  <span className="sm:hidden">All</span>
                  <span className="hidden sm:inline">Whole team</span>
                </>
              )}
              {late > 0 ? (
                <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-coral-deep">
                  <AlarmClock size={13} strokeWidth={2} aria-hidden className="hidden sm:block" />
                  {late}
                  <span className="sr-only"> late</span>
                </span>
              ) : (
                <span className="text-[13px] font-medium text-ink-muted">
                  0<span className="sr-only"> late</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="grid items-start gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        {/* 2. The team, most late first */}
        <Card className="overflow-hidden xl:sticky xl:top-6">
          <div className="border-b border-sand px-4 py-3 sm:px-5">
            <h2 className="m-0 text-[16px] font-semibold text-teal">Team</h2>
            <p className="m-0 text-[13px] text-ink-muted">Most late first. Tap a name to see only theirs.</p>
          </div>
          {people.length === 0 ? (
            <p className="m-0 p-5 text-[14px] text-ink-soft">No active team members here yet.</p>
          ) : (
            <ul className="divide-y divide-sand">
              {people.map((p) => (
                <PersonRow key={p.key} p={p} maxLate={maxLate} current={person?.key === p.key} href={followUpsHref({ team, show, person: person?.key === p.key ? undefined : p.key })} />
              ))}
            </ul>
          )}
        </Card>

        {/* 3. The tasks, grouped by person */}
        <div className="min-w-0">
          {/* The "Show" filter (which tasks): light chips with a label, unlike the team tabs above. */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[13px] font-semibold text-ink-muted">Show</span>
            <nav aria-label="Show" className="contents">
              {FOLLOW_SHOWS.map((s) => {
                const current = s === show;
                return (
                  <Link
                    key={s}
                    href={followUpsHref({ team, show: s, person: person?.key })}
                    scroll={false}
                    aria-current={current ? 'page' : undefined}
                    className={cn(
                      'inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border px-4 text-[14px] font-semibold',
                      current ? 'border-teal bg-mist text-teal' : 'border-sand bg-white text-ink-soft hover:border-teal hover:text-teal'
                    )}
                  >
                    {current && <Check size={14} strokeWidth={2.5} aria-hidden />}
                    {FOLLOW_SHOW_LABELS[s]}
                    <span className={cn('text-[13px]', showCounts[s] === 0 ? 'font-normal text-ink-muted' : current ? 'text-teal' : 'text-ink')}>
                      {showCounts[s]}
                    </span>
                  </Link>
                );
              })}
            </nav>
            {person && (
              // The person picked in the Team list, as a chip that clears it.
              <Link
                href={followUpsHref({ team, show })}
                scroll={false}
                aria-label={`Showing only ${person.name}. Show everyone`}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-teal px-4 text-[14px] font-semibold text-white hover:bg-night"
              >
                Only {person.name}
                <X size={15} strokeWidth={2.5} aria-hidden />
              </Link>
            )}
          </div>

          {groups.length === 0 ? (
            <Card className="p-10 text-center sm:p-12">
              <CheckCircle2 size={40} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
              <p className="m-0 text-[16px] font-medium text-ink">{emptyText(show, person)}</p>
            </Card>
          ) : (
            <div className="space-y-4">
              {groups.map(({ p, rows }) => (
                <Card key={p.key} className="overflow-hidden">
                  <div className="flex flex-wrap items-center gap-3 border-b border-sand bg-cream px-4 py-3 sm:px-5">
                    <Avatar p={p} />
                    <div className="min-w-0 flex-1">
                      <h2 className="m-0 truncate text-[16px] font-semibold text-ink">{p.name}</h2>
                      <p className="m-0 text-[13px] text-ink-muted">{FOLLOW_ROLE_LABELS[p.team]}</p>
                    </div>
                    <p className="m-0 flex flex-wrap items-center gap-x-3 text-[13px] text-ink-soft">
                      {p.late > 0 && (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-coral-deep">
                          <AlarmClock size={14} strokeWidth={2} aria-hidden />
                          {p.late} late
                        </span>
                      )}
                      {p.today > 0 && <span className="whitespace-nowrap">{p.today} due today</span>}
                      {p.upcoming > 0 && <span className="whitespace-nowrap">{p.upcoming} upcoming</span>}
                    </p>
                  </div>
                  <ul className="divide-y divide-sand">
                    {rows.map((r) => (
                      <TaskRow key={r.id} r={r} now={now} href={followUpsHref({ team, show, person: person?.key, open: r.id })} current={journey?.task.id === r.id} />
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
          )}

          <p className="mt-4 text-[13px] text-ink-muted">
            Late is counted in working time: Monday to Saturday, 9:00 am to 6:00 pm. A call&apos;s due time is its latest follow-up time.
          </p>
        </div>
      </div>

      {journey && <FollowJourneyPanel journey={journey} closeHref={followUpsHref({ team, show, person: person?.key })} now={now} />}
    </AdminShell>
  );
}

function emptyText(show: FollowShow, person: FollowPerson | null): string {
  const who = person ? (person.assigned ? person.name : 'Nobody here') : null;
  if (show === 'late') return who ? `${who} has no late tasks.` : 'No late tasks. Everyone is on time.';
  if (show === 'today') return who ? `${who} has nothing else due today.` : 'Nothing else is due today.';
  if (show === 'upcoming') return who ? `${who} has no upcoming tasks.` : 'No upcoming tasks.';
  return who ? `${who} has no open tasks.` : 'No open tasks.';
}

// One headline number. `alert`: the number is about late work (coral-deep, always next to its label and icon, never
// colour alone). `words`: the value is words ("2 working days"), set smaller so it fits.
function Tile({
  icon: Icon,
  label,
  value,
  unit,
  note,
  alert = false,
  words = false,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  unit?: string;
  note: string;
  alert?: boolean;
  words?: boolean;
}) {
  return (
    <Card className="flex min-w-0 flex-col p-4 sm:p-5">
      <p className="m-0 flex items-center gap-2 text-[13px] font-semibold text-ink-soft">
        <Icon size={16} strokeWidth={2} aria-hidden className="shrink-0 text-teal" />
        <span className="min-w-0">{label}</span>
      </p>
      <p
        className={cn(
          'm-0 mt-3 flex flex-wrap items-baseline gap-x-2 font-heading font-semibold',
          words ? 'text-[22px] leading-8 sm:text-[26px] sm:leading-11' : 'text-[36px] leading-10 sm:text-[44px] sm:leading-11',
          alert ? 'text-coral-deep' : 'text-teal'
        )}
      >
        {value}
        {unit && <span className="font-body text-[15px] font-medium leading-6 text-ink-muted">{unit}</span>}
      </p>
      <p className="m-0 mt-1 line-clamp-2 text-[13px] leading-5 text-ink-muted">{note}</p>
    </Card>
  );
}

function Avatar({ p }: { p: FollowPerson }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-heading text-[14px] font-semibold',
        p.assigned ? 'bg-mist text-teal' : 'border border-dashed border-ink-muted bg-white text-ink-muted'
      )}
    >
      {p.assigned ? initials(p.name) : '?'}
    </span>
  );
}

// One team member: name, role, how many late (with a bar against the person with the most), or "On time".
function PersonRow({ p, maxLate, current, href }: { p: FollowPerson; maxLate: number; current: boolean; href: string }) {
  const rest = [p.today > 0 ? `${p.today} due today` : null, p.late === 0 && p.today === 0 && p.upcoming > 0 ? `${p.upcoming} upcoming` : null]
    .filter(Boolean)
    .join(' · ');
  return (
    <li>
      <Link
        href={href}
        scroll={false}
        aria-current={current ? 'true' : undefined}
        className={cn('flex min-h-16 items-center gap-3 px-4 py-3 sm:px-5', current ? 'bg-mist' : 'hover:bg-cream')}
      >
        <Avatar p={p} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="m-0 truncate text-[15px] font-semibold text-ink">{p.name}</p>
            {p.late > 0 ? (
              <p className="m-0 flex shrink-0 items-center gap-1 whitespace-nowrap text-[14px] font-semibold text-coral-deep">
                <AlarmClock size={14} strokeWidth={2} aria-hidden />
                {p.late} late
              </p>
            ) : (
              <p className="m-0 flex shrink-0 items-center gap-1 whitespace-nowrap text-[13px] font-medium text-teal">
                <CheckCircle2 size={14} strokeWidth={2} aria-hidden />
                On time
              </p>
            )}
          </div>
          <p className="m-0 truncate text-[13px] text-ink-muted">
            {FOLLOW_ROLE_LABELS[p.team]}
            {rest && ` · ${rest}`}
            {p.late > 0 && ` · longest ${lateSpan(p.worst_minutes).toLowerCase()}`}
          </p>
          {p.late > 0 && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-sand" aria-hidden>
              <div className="h-full rounded-full bg-coral-deep" style={{ width: `${Math.max(6, Math.round((p.late / maxLate) * 100))}%` }} />
            </div>
          )}
        </div>
      </Link>
    </li>
  );
}

// One task: what it is, for which client (name and the last 4 digits of the number), what was done so far, and how
// late it is (or when it is due). The whole row opens the client's journey; the arrow on the right says so.
function TaskRow({ r, now, href, current }: { r: FollowRow; now: Date; href: string; current: boolean }) {
  return (
    <li>
      <Link
        href={href}
        scroll={false}
        aria-current={current ? 'true' : undefined}
        aria-label={`${followKindLabel(r)}, ${followClientName(r)}. Open the journey`}
        className={cn('group flex items-center gap-3 p-4 sm:gap-4 sm:px-5', current ? 'bg-mist' : 'hover:bg-cream')}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
          <div className="min-w-0 flex-1">
            <p className="m-0 text-[12px] font-semibold uppercase tracking-[0.05em] text-teal">{followKindLabel(r)}</p>
            <p className="m-0 flex flex-wrap items-baseline gap-x-2">
              <span className="wrap-break-word text-[16px] font-semibold text-ink">{followClientName(r)}</span>
              {r.phone_end && (
                <span className="whitespace-nowrap text-[13px] text-ink-muted">
                  ending <span className="font-semibold tabular-nums text-ink-soft">{r.phone_end}</span>
                </span>
              )}
            </p>
            <p className="m-0 text-[14px] text-ink-soft">{followContext(r)}</p>
          </div>
          <div className="flex shrink-0 flex-row flex-wrap items-center gap-x-3 gap-y-1 sm:flex-col sm:flex-nowrap sm:items-end sm:gap-1">
            <FollowDueBadge dueAt={r.due_at} now={now} />
            {r.status === 'late' && <p className="m-0 whitespace-nowrap text-[13px] text-ink-muted">was due {dueLabel(r.due_at, now)}</p>}
          </div>
        </div>
        <ChevronRight size={20} strokeWidth={2} aria-hidden className="shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-teal" />
      </Link>
    </li>
  );
}
