import { AlarmClock, CalendarClock } from 'lucide-react';
import { SidePanel } from '../purchases/SidePanel';
import { TaskMarker } from './TaskMarker';
import { JourneyView } from '../purchases/JourneyView';
import { PurchaseStatusPill } from '../purchases/PurchasePills';
import { cn } from '../brand';
import { formatAmount } from '../payments/format';
import { presentationLabel } from '../../lib/booking';
import { dueLabel } from '../../lib/calls';
import { buildJourney, type JourneyTaskKey } from '../../lib/journey';
import { buildPackageJourney } from '../../lib/sessions';
import {
  FOLLOW_JOURNEY_TITLES,
  FOLLOW_ROLE_LABELS,
  followClientName,
  followContext,
  followKindLabel,
  followStatus,
  lateLevel,
  lateMinutes,
  lateText,
  type FollowTask,
} from '../../lib/follow-ups';
import type { FollowJourney } from '../../lib/services/follow-ups';

const LATE_BADGE: Record<1 | 2 | 3, string> = {
  1: 'border border-sand bg-cream text-coral-deep',
  2: 'border border-coral-deep bg-white text-coral-deep',
  3: 'border border-coral-deep bg-coral-deep text-white',
};

/** How late a task is ("3 h late", stronger the later), or when it is due. Icon and words, never colour alone. */
export function FollowDueBadge({ dueAt, now }: { dueAt: string; now: Date }) {
  if (followStatus(dueAt, now) === 'late') {
    const minutes = lateMinutes(dueAt, now);
    return (
      <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-[13px] font-semibold', LATE_BADGE[lateLevel(minutes)])}>
        <AlarmClock size={14} strokeWidth={2} aria-hidden />
        {lateText(minutes)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-mist px-3 py-1 text-[13px] font-semibold text-teal">
      <CalendarClock size={14} strokeWidth={2} aria-hidden />
      Due {dueLabel(dueAt, now)}
    </span>
  );
}

/** The step of the journey a task belongs to. */
function journeyKey(t: FollowTask): string {
  if (t.kind === 'session' || t.team === 'crm') return `session-${t.session_no ?? 1}`;
  const keys: Partial<Record<string, JourneyTaskKey>> = {
    payment: 'payment',
    assessment: 'assessment',
    booking: 'booking',
    presentation: 'presentation',
    package: 'package',
    pending_payment: 'pending',
  };
  return keys[t.kind] ?? '';
}

// The journey behind one task of Team follow-ups, in a right-side panel (owner, 2026-12-03). READ ONLY: no buttons
// that change anything. A coordinator's call or a report presentation shows the assessment purchase journey; a CRM call
// or a session shows the package journey. Of the client: the name and the last 4 digits of the number, nothing else.
// The task the PC opened is named at the top and marked in the journey.
export function FollowJourneyPanel({ journey, closeHref, now }: { journey: FollowJourney; closeHref: string; now: Date }) {
  const t = journey.task;
  const late = followStatus(t.due_at, now) === 'late';
  const actions = { [journeyKey(t)]: <TaskMarker late={late} /> };

  return (
    <SidePanel title={followClientName(t)} closeHref={closeHref}>
      <div className="mb-4 grid gap-1">
        {t.phone_end && (
          <p className="m-0 text-[14px] text-ink-soft">
            Mobile ending <span className="font-mono text-[15px] font-semibold text-ink">{t.phone_end}</span>
          </p>
        )}
        {journey.type === 'assessment' ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[15px] text-ink">
              <span>Assessment purchase</span>
              <PurchaseStatusPill status={journey.purchase.status} notInterested={journey.purchase.not_interested} />
            </div>
            <p className="m-0 text-[14px] text-ink-soft">
              Coordinator: <span className="font-medium text-ink">{journey.purchase.coordinator_name ?? 'None yet'}</span>
            </p>
          </>
        ) : (
          <>
            <p className="m-0 text-[15px] text-ink">
              Package · {journey.sessions.filter((s) => s.status === 'done').length} of {journey.sessions_total} sessions done
            </p>
            <p className="m-0 text-[14px] text-ink-soft">
              Paid {formatAmount(journey.paid_paise)} of {formatAmount(journey.total_paise)}
            </p>
            <p className="m-0 text-[14px] text-ink-soft">
              CRM: <span className="font-medium text-ink">{journey.crm_name ?? 'Not assigned yet'}</span>
            </p>
          </>
        )}
      </div>

      {/* The task the PC is following up on */}
      <section
        aria-label="The task"
        className={cn('mb-6 grid gap-2 rounded-card border p-4', late ? 'border-coral-deep bg-cream' : 'border-sand bg-mist')}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 text-[13px] font-semibold uppercase tracking-[0.04em] text-teal">{followKindLabel(t)}</p>
          <FollowDueBadge dueAt={t.due_at} now={now} />
        </div>
        <p className="m-0 text-[15px] text-ink">
          {FOLLOW_ROLE_LABELS[t.team]}: <span className="font-semibold">{t.owner_name ?? 'Not assigned yet'}</span>
        </p>
        <p className="m-0 text-[14px] text-ink-soft">{followContext(t)}</p>
        <p className="m-0 text-[13px] text-ink-muted">
          {late ? 'Was due' : 'Due'} {dueLabel(t.due_at, now)}
        </p>
      </section>

      {journey.type === 'assessment' ? (
        <JourneyView
          heading={FOLLOW_JOURNEY_TITLES.assessment}
          actions={actions}
          tasks={buildJourney(
            {
              status: journey.purchase.status,
              beforeSystem: journey.purchase.before_system,
              coordinatorName: journey.purchase.coordinator_name,
              calls: journey.purchase.calls,
              payments: journey.purchase.payments,
              blockedTries: journey.purchase.blocked_tries,
              presentation: journey.purchase.presentation,
              packagePayments: journey.purchase.pkg.payments,
              packageStartPaise: journey.purchase.pkg.start_paise,
              packagePlans: journey.purchase.pkg.plans,
              slotLabel: presentationLabel,
            },
            now
          )}
        />
      ) : (
        <JourneyView
          heading={FOLLOW_JOURNEY_TITLES.package}
          numbered={false}
          actions={actions}
          tasks={buildPackageJourney(
            {
              sessionsTotal: journey.sessions_total,
              totalPaise: journey.total_paise,
              paidPaise: journey.paid_paise,
              milestones: journey.milestones,
              sessions: journey.sessions,
              payments: journey.payments,
              calls: journey.calls,
              plans: journey.plans,
            },
            now
          )}
        />
      )}

      <p className="m-0 border-t border-sand pt-3 text-[13px] text-ink-muted">
        Read only. The {t.team === 'crm' ? 'CRM' : FOLLOW_ROLE_LABELS[t.team].toLowerCase()} makes the changes from their own page.
      </p>
    </SidePanel>
  );
}
