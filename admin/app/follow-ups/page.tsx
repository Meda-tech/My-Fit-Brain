import Link from 'next/link';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { AlarmClock, CheckCircle2, ChevronRight, Hourglass, Users, type LucideIcon } from 'lucide-react';
import { requireStaff } from '../../lib/auth';
import { AdminShell } from '../../components/AdminShell';
import { PageHeader } from '../../components/PageHeader';
import { Card, cn } from '../../components/brand';
import { AutoRefresh } from '../../components/follow-ups/AutoRefresh';
import { FollowDueBadge, FollowJourneyPanel } from '../../components/follow-ups/FollowJourneyPanel';
import { UpcomingDetails } from '../../components/follow-ups/UpcomingDetails';
import { PanelHost } from '../../components/panel/PanelHost';
import { PanelLink } from '../../components/panel/PanelLink';
import { dueLabel } from '../../lib/calls';
import {
  FOLLOW_ROLE_LABELS,
  FOLLOW_TEAMS,
  FOLLOW_TEAM_LABELS,
  followClientName,
  followContext,
  followKindLabel,
  followPeople,
  followTotals,
  followUpsHref,
  initials,
  isFollowTeam,
  lateSpan,
  lateSpanParts,
  type FollowPerson,
  type FollowRow,
  type FollowTeam,
} from '../../lib/follow-ups';
import { canViewFollowUps, followUpJourney, listFollowUps } from '../../lib/services/follow-ups';
import { syncCalls } from '../../lib/services/purchases';
import { loadFollowPanelAction } from './panel-actions';

export const dynamic = 'force-dynamic';

// Team follow-ups (owner, 2026-12-03): the process coordinator's one page; super admins see it too. READ ONLY: nothing
// to type or save. It answers "who is late, with what, and by how much" so the PC can call that person:
//   1. three numbers (late now · people with late tasks · longest late);
//   2. the team, most late first (also the people who are on time); a name shows only that person's tasks;
//   3. every late task, grouped by person (no Late / Due today / Upcoming filter: owner, 2026-12-04, "as simple as
//      possible"). A task opens the client's journey in a right-side panel (?open=<task>), read only: the assessment
//      purchase journey for a coordinator's call or a report presentation, the package journey for a CRM call or a
//      session.
// Of a client only the name and the last 4 digits of the number show (owner, 2026-12-03).
// "Late" is counted in working time (Mon–Sat, 9 am–6 pm), like every due time in the system.
export default async function FollowUpsPage({
  searchParams,
}: {
  searchParams: Promise<{ team?: string; person?: string; open?: string }>;
}) {
  const { profile } = await requireStaff();
  if (!canViewFollowUps(profile.role)) redirect('/dashboard');
  const sp = await searchParams;

  // The 30-minute rule for Payment calls runs after the page is sent (as on My tasks): a call that reaches its
  // 30 minutes shows on the next refresh, a minute later.
  after(syncCalls);
  // The list, and the journey of the task that is open (only a task in this person's own list opens). A task is in
  // the address only after a reload or the minute-by-minute refresh: a row opened on this page is loaded by PanelHost.
  const openId = sp.open && /^(call|presentation|session):[0-9a-f-]{36}$/i.test(sp.open) ? sp.open : null;
  const [{ tasks, staff }, journey] = await Promise.all([listFollowUps(), openId ? followUpJourney(openId) : Promise.resolve(null)]);

  const now = new Date();
  const everyone = followPeople(tasks, staff, now);
  const team: FollowTeam | '' = isFollowTeam(sp.team) ? sp.team : '';
  const people = team ? everyone.filter((p) => p.team === team) : everyone;
  const person = people.find((p) => p.key === sp.person) ?? null;

  const totals = followTotals(people);
  // Each person's late tasks, and below them (collapsed) what is still on time: due later today or upcoming.
  const groups = (person ? [person] : people)
    .map((p) => ({ p, late: p.rows.filter((r) => r.status === 'late'), coming: p.rows.filter((r) => r.status !== 'late') }))
    .filter((g) => g.late.length + g.coming.length > 0);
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

      {/* 1. The three numbers */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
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
        <div className="col-span-2 sm:col-span-1">
          <Tile
            icon={Hourglass}
            label="Longest late"
            value={worstSpan ? worstSpan.value : 'None'}
            unit={worstSpan?.unit || undefined}
            note={totals.worst ? `${worstOwner?.name ?? 'Not assigned yet'} · ${followKindLabel(totals.worst)}` : 'Nothing is late'}
            alert={!!totals.worst}
            words={!worstSpan || !worstSpan.unit}
          />
        </div>
      </div>

      {/* The team switch (which part of the team): underlined tabs, names only (the late counts are in the Team list). */}
      <nav aria-label="Team" className="-mx-4 mb-5 flex overflow-x-auto border-b border-sand px-2 sm:mx-0 sm:gap-1 sm:px-0">
        {(['', ...FOLLOW_TEAMS] as const).map((t) => {
          const current = t === team;
          return (
            <Link
              key={t || 'all'}
              href={followUpsHref({ team: t })}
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
              <AllMembersRow late={totals.late} current={!person} href={followUpsHref({ team })} />
              {people.map((p) => (
                <PersonRow key={p.key} p={p} maxLate={maxLate} current={person?.key === p.key} href={followUpsHref({ team, person: person?.key === p.key ? undefined : p.key })} />
              ))}
            </ul>
          )}
        </Card>

        {/* 3. The tasks, grouped by person: late ones first, then (collapsed) the upcoming ones */}
        <div className="min-w-0">
          {groups.length === 0 ? (
            <Card className="p-10 text-center sm:p-12">
              <CheckCircle2 size={40} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
              <p className="m-0 text-[16px] font-medium text-ink">
                {person ? `${person.assigned ? person.name : 'Nobody here'} has no open tasks.` : 'No open tasks.'}
              </p>
            </Card>
          ) : (
            <div className="space-y-4">
              {groups.map(({ p, late, coming }) => (
                <Card key={p.key} className="overflow-hidden">
                  <div className="flex flex-wrap items-center gap-3 border-b border-sand bg-cream px-4 py-3 sm:px-5">
                    <Avatar p={p} />
                    <div className="min-w-0 flex-1">
                      <h2 className="m-0 truncate text-[16px] font-semibold text-ink">{p.name}</h2>
                      <p className="m-0 text-[13px] text-ink-muted">{FOLLOW_ROLE_LABELS[p.team]}</p>
                    </div>
                    {p.late > 0 ? (
                      <p className="m-0 inline-flex items-center gap-1 whitespace-nowrap text-[14px] font-semibold text-coral-deep">
                        <AlarmClock size={14} strokeWidth={2} aria-hidden />
                        {p.late} late
                      </p>
                    ) : (
                      <p className="m-0 inline-flex items-center gap-1 whitespace-nowrap text-[13px] font-medium text-teal">
                        <CheckCircle2 size={14} strokeWidth={2} aria-hidden />
                        No late tasks
                      </p>
                    )}
                  </div>
                  {late.length > 0 && (
                    <ul className="divide-y divide-sand">
                      {late.map((r) => (
                        <TaskRow key={r.id} r={r} now={now} href={followUpsHref({ team, person: person?.key, open: r.id })} />
                      ))}
                    </ul>
                  )}
                  {coming.length > 0 && (
                    <UpcomingDetails className={cn('group/up', late.length > 0 && 'border-t border-sand')} startOpen={coming.some((r) => r.id === openId)}>
                      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 px-4 py-3 text-[14px] font-semibold text-teal hover:bg-cream sm:px-5 [&::-webkit-details-marker]:hidden">
                        <ChevronRight size={18} strokeWidth={2} aria-hidden className="shrink-0 transition-transform group-open/up:rotate-90" />
                        Upcoming tasks ({coming.length})
                        <span className="font-normal text-ink-muted">
                          {[p.today > 0 ? `${p.today} due today` : null, p.upcoming > 0 ? `${p.upcoming} later` : null].filter(Boolean).join(' · ')}
                        </span>
                      </summary>
                      <ul className="divide-y divide-sand border-t border-sand">
                        {coming.map((r) => (
                          <TaskRow key={r.id} r={r} now={now} href={followUpsHref({ team, person: person?.key, open: r.id })} />
                        ))}
                      </ul>
                    </UpcomingDetails>
                  )}
                </Card>
              ))}
            </div>
          )}

          <p className="mt-4 text-[13px] text-ink-muted">
            Late is counted in working time: Monday to Saturday, 9:00 am to 6:00 pm. A call&apos;s due time is its latest follow-up time.
          </p>
        </div>
      </div>

      <PanelHost serverId={openId} stamp={now.getTime()} load={loadFollowPanelAction}>
        {journey && <FollowJourneyPanel journey={journey} closeHref={followUpsHref({ team, person: person?.key })} now={now} />}
      </PanelHost>
    </AdminShell>
  );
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
    <Card className="flex h-full min-w-0 flex-col p-4 sm:p-5">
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

// The first row of the Team list: everyone in the team picked above, selected unless one person is picked.
function AllMembersRow({ late, current, href }: { late: number; current: boolean; href: string }) {
  return (
    <li>
      <Link
        href={href}
        scroll={false}
        aria-current={current ? 'true' : undefined}
        className={cn('flex min-h-16 items-center gap-3 px-4 py-3 sm:px-5', current ? 'bg-mist' : 'hover:bg-cream')}
      >
        <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal text-white">
          <Users size={18} strokeWidth={2} />
        </span>
        <div className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
          <p className="m-0 truncate text-[15px] font-semibold text-ink">All members</p>
          {late > 0 ? (
            <p className="m-0 flex shrink-0 items-center gap-1 whitespace-nowrap text-[14px] font-semibold text-coral-deep">
              <AlarmClock size={14} strokeWidth={2} aria-hidden />
              {late} late
            </p>
          ) : (
            <p className="m-0 flex shrink-0 items-center gap-1 whitespace-nowrap text-[13px] font-medium text-teal">
              <CheckCircle2 size={14} strokeWidth={2} aria-hidden />
              No late tasks
            </p>
          )}
        </div>
      </Link>
    </li>
  );
}

// One team member: name, role, how many late (with a bar against the person with the most), or "No late tasks".
function PersonRow({ p, maxLate, current, href }: { p: FollowPerson; maxLate: number; current: boolean; href: string }) {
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
                No late tasks
              </p>
            )}
          </div>
          <p className="m-0 truncate text-[13px] text-ink-muted">
            {FOLLOW_ROLE_LABELS[p.team]}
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
function TaskRow({ r, now, href }: { r: FollowRow; now: Date; href: string }) {
  return (
    <li>
      <PanelLink
        href={href}
        id={r.id}
        label={followClientName(r)}
        aria-label={`${followKindLabel(r)}, ${followClientName(r)}. Open the journey`}
        className="group flex items-center gap-3 p-4 hover:bg-cream sm:gap-4 sm:px-5"
        activeClassName="bg-mist"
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
      </PanelLink>
    </li>
  );
}
