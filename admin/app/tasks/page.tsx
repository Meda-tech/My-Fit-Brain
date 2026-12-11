import Link from 'next/link';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { PhoneCall } from 'lucide-react';
import { requireStaff } from '../../lib/auth';
import { AdminShell } from '../../components/AdminShell';
import { PageHeader } from '../../components/PageHeader';
import { Card, cn } from '../../components/brand';
import { PurchasePanel } from '../../components/purchases/PurchasePanel';
import { PanelHost } from '../../components/panel/PanelHost';
import { PanelLink } from '../../components/panel/PanelLink';
import { loadPurchasePanelAction } from '../purchases/panel-actions';
import { CallDoneButton } from '../../components/calls/CallDoneButton';
import { BookPresentationButton } from '../../components/booking/BookPresentationButton';
import { BookSessionButton } from '../../components/sessions/BookSessionButton';
import { PackagePaymentDialog } from '../../components/packages/PackagePaymentDialog';
import { OfflinePaymentDialog } from '../../components/payments/OfflinePaymentDialog';
import { TaskFilters } from '../../components/calls/TaskFilters';
import { CALL_KIND_LABELS, TASK_SHOWS, dueLabel, isCallLate, isTaskShow, tasksHref, type TaskShow } from '../../lib/calls';
import { isCrm } from '../../lib/roles';
import { canViewPurchases, getPurchase, syncCalls } from '../../lib/services/purchases';
import { listCallStaff, listCrmTasks, listTasks, type CrmTaskRow, type TaskRow } from '../../lib/services/calls';
import { unmarkedPresentations, type PresentationRow } from '../../lib/services/presentations';
import { PresentationDoneButton } from '../../components/presentations/PresentationDoneButton';
import { presentationLabel } from '../../lib/booking';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EMPTY: Record<TaskShow, string> = {
  all: 'No calls to make right now.',
  late: 'No late calls.',
  upcoming: 'No upcoming calls.',
  unmarked: 'Every presentation whose time has passed is marked done.',
};

type Row = { crm: false; t: TaskRow } | { crm: true; t: CrmTaskRow };

// My tasks: the open calls in ONE list by due time, soonest (late) first (owner, 2026-11-20). Filters at the top:
// All · Late only · Upcoming, and the staff member for super admins. A coordinator sees the calls of their own clients
// (Payment, Assessment, Booking, Package, Pending payment); a CRM sees the CRM calls of their own clients (Welcome,
// Reminder, Session booking, Instalment; CRM sessions step 2, 2026-11-28); super admins see all of them. A coordinator
// row opens the same right-side panel as Purchases; a CRM row opens the package on the CRM page. The row's buttons:
// what the call is for (Book presentation, Book session, Reschedule, Add payment) and Mark as call done.
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{ coordinator?: string; show?: string; late?: string; open?: string }>;
}) {
  const { profile } = await requireStaff();
  const crm = isCrm(profile.role);
  if (!canViewPurchases(profile.role) && !crm) redirect('/dashboard');
  const sp = await searchParams;
  const superAdmin = profile.role === 'super_admin';
  // One filter for super admins: a coordinator (their calls) or a CRM person (their CRM calls).
  const staffId = superAdmin && sp.coordinator && UUID.test(sp.coordinator) ? sp.coordinator : '';
  const asked: TaskShow = isTaskShow(sp.show) ? sp.show : sp.late === '1' ? 'late' : 'all';
  const show: TaskShow = asked === 'unmarked' && !superAdmin ? 'all' : asked;
  const openId = !crm && sp.open && UUID.test(sp.open) ? sp.open : null;

  // The 30-minute rule (Payment calls, package tries) runs after the page is sent, off the page's critical path:
  // a call that reaches its 30 minutes shows on the next load. Paid / completed / booked are instant (triggers).
  // CRM calls need no sync: they follow the sessions at once (triggers).
  if (!crm) after(syncCalls);
  const [tasks, crmTasks, staff, open, unmarked] = await Promise.all([
    crm ? Promise.resolve([] as TaskRow[]) : listTasks({ coordinatorId: staffId }),
    crm || superAdmin ? listCrmTasks({ crmId: staffId }) : Promise.resolve([] as CrmTaskRow[]),
    superAdmin ? listCallStaff() : Promise.resolve(null),
    openId ? getPurchase(openId) : Promise.resolve(null),
    superAdmin ? unmarkedPresentations() : Promise.resolve([] as PresentationRow[]),
  ]);

  const now = new Date();
  const all: Row[] = [...tasks.map((t) => ({ crm: false as const, t })), ...crmTasks.map((t) => ({ crm: true as const, t }))].sort(
    (a, b) => new Date(a.t.due_at).getTime() - new Date(b.t.due_at).getTime()
  );
  const inShow = (s: TaskShow) => (r: Row) => s !== 'unmarked' && (s === 'all' || (s === 'late') === isCallLate(r.t.due_at, now));
  const counts = {
    ...(Object.fromEntries(TASK_SHOWS.map((s) => [s, all.filter(inShow(s)).length])) as Record<TaskShow, number>),
    unmarked: unmarked.length,
  };
  const rows = all.filter(inShow(show));

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <PageHeader
        title="My tasks"
        description={superAdmin ? 'Every open call, soonest first.' : 'The calls to make for your clients, soonest first.'}
      />

      <TaskFilters coordinators={staff} coordinatorId={staffId} show={show} counts={counts} showUnmarked={superAdmin} />

      {show === 'unmarked' ? (
        <UnmarkedList rows={unmarked} />
      ) : rows.length === 0 ? (
        <Card className="p-10 text-center sm:p-12">
          <PhoneCall size={40} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
          <p className="text-[16px] font-medium text-ink">{EMPTY[show]}</p>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-sand">
            {rows.map((r) => {
              const { t } = r;
              const late = isCallLate(t.due_at, now);
              const client = t.client_name ?? t.phone;
              return (
                <li
                  key={t.call_id}
                  className="relative flex flex-col gap-3 p-4 hover:bg-cream has-[a[aria-current=true]]:bg-mist sm:flex-row sm:items-center sm:gap-4 sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="m-0 text-[13px] font-semibold uppercase tracking-[0.04em] text-teal">{CALL_KIND_LABELS[t.kind]}</p>
                    {/* The link covers the whole row; the buttons stay above it. A coordinator's call opens the
                        purchase's panel here; a CRM call opens the package on the CRM page. */}
                    {r.crm ? (
                      <Link href={`/crm?open=${r.t.package_id}`} scroll={false} className="font-semibold text-ink after:absolute after:inset-0">
                        {client}
                      </Link>
                    ) : (
                      <PanelLink href={tasksHref(staffId, show, r.t.purchase_id)} id={r.t.purchase_id} label={client} className="font-semibold text-ink after:absolute after:inset-0">
                        {client}
                      </PanelLink>
                    )}
                    {t.client_name && <span className="ml-2 font-mono text-[12px] text-ink-muted">{t.phone}</span>}
                    <p className="m-0 text-[14px] text-ink-soft">
                      {r.crm ? 'Package' : r.t.test_name} · {t.context}
                    </p>
                    {superAdmin && (
                      <p className="m-0 text-[13px] text-ink-muted">
                        {r.crm ? `CRM: ${r.t.crm_name ?? 'Not assigned yet'}` : `Coordinator: ${r.t.coordinator_name ?? 'None yet'}`}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                    <p className={cn('m-0 text-[14px] sm:text-right', late ? 'font-semibold text-coral-deep' : 'text-ink-soft')}>
                      {late ? 'Late · was due ' : 'Due '}
                      <span className="whitespace-nowrap">{dueLabel(t.due_at, now)}</span>
                    </p>
                    <div className="relative z-10 flex flex-wrap justify-end gap-2">
                      {r.crm ? <CrmButtons t={r.t} client={client} /> : <CoordinatorButtons t={r.t} client={client} staffName={profile.full_name} superAdmin={superAdmin} />}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      {/* A row opens its panel in the browser: only that panel is read, the list stays as it is. */}
      {!crm && (
        <PanelHost serverId={openId} stamp={now.getTime()} load={loadPurchasePanelAction.bind(null, 'tasks')}>
          {open && <PurchasePanel purchase={open} closeHref={tasksHref(staffId, show)} now={now} canCancelBooking={superAdmin} canReschedule={superAdmin || profile.role === 'coordinator'} />}
        </PanelHost>
      )}
    </AdminShell>
  );
}

function CoordinatorButtons({ t, client, staffName, superAdmin }: { t: TaskRow; client: string; staffName: string; superAdmin: boolean }) {
  return (
    <>
      {t.can_book && <BookPresentationButton purchaseId={t.purchase_id} clientLabel={client} testName={t.test_name} />}
      {t.kind === 'payment' && <OfflinePaymentDialog purchase={{ id: t.purchase_id, testCode: t.test_code, testName: t.test_name }} staffName={staffName} />}
      {(t.kind === 'package' || t.kind === 'pending_payment') && <PackagePaymentDialog purchaseId={t.purchase_id} clientLabel={client} />}
      <CallDoneButton callId={t.call_id} kind={t.kind} priorCalls={t.prior_calls} adminOnlyNotInterested={t.package_part_paid && !superAdmin} />
    </>
  );
}

// A CRM call's buttons: Book session inside the Welcome, Session booking and Instalment calls (once the session is paid
// for), Add package payment inside the Instalment call, Reschedule inside the Reminder call.
function CrmButtons({ t, client }: { t: CrmTaskRow; client: string }) {
  return (
    <>
      {(t.kind === 'instalment' || (t.kind !== 'reminder' && t.needed_paise > 0)) && t.paid_paise < t.total_paise && <PackagePaymentDialog purchaseId={t.parent_purchase_id} clientLabel={client} />}
      {t.kind !== 'reminder' && t.can_book && <BookSessionButton packageId={t.package_id} sessionNo={t.session_no} clientLabel={client} />}
      {t.kind === 'reminder' && t.session_id && t.slot && (
        <BookSessionButton packageId={t.package_id} sessionNo={t.session_no} clientLabel={client} reschedule={{ sessionId: t.session_id, current: t.slot }} />
      )}
      <CallDoneButton callId={t.call_id} kind={t.kind} priorCalls={t.prior_calls} />
    </>
  );
}

// Super admins: presentations whose slot time has passed but nobody marked done, oldest first. Marking one done
// here creates its Package call (as from My presentations).
function UnmarkedList({ rows }: { rows: PresentationRow[] }) {
  if (rows.length === 0) {
    return (
      <Card className="p-10 text-center sm:p-12">
        <PhoneCall size={40} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
        <p className="text-[16px] font-medium text-ink">{EMPTY.unmarked}</p>
      </Card>
    );
  }
  return (
    <Card className="overflow-hidden">
      <ul className="divide-y divide-sand">
        {rows.map((r) => {
          const client = r.client_name ?? r.phone;
          return (
            <li key={r.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="m-0 text-[13px] font-semibold uppercase tracking-[0.04em] text-coral-deep">Presentation not marked done</p>
                <Link href={`/purchases?tab=paid&open=${r.purchase_id}`} className="font-semibold text-ink hover:underline">
                  {client}
                </Link>
                <p className="m-0 text-[14px] text-ink-soft">
                  {r.test_name} · {r.counsellor_name ?? 'Counsellor'} · {presentationLabel(r.on_date, r.start_time, r.end_time)}
                </p>
                <p className="m-0 text-[13px] text-ink-muted">Coordinator: {r.coordinator_name ?? 'None yet'}</p>
              </div>
              <div className="flex flex-wrap gap-2 sm:justify-end">
                <PresentationDoneButton bookingId={r.id} summary={`${client} · ${presentationLabel(r.on_date, r.start_time, r.end_time)}`} />
                <BookPresentationButton
                  purchaseId={r.purchase_id}
                  clientLabel={client}
                  testName={r.test_name}
                  reschedule={{
                    bookingId: r.id,
                    currentLabel: `${r.counsellor_name ?? 'Counsellor'} · ${presentationLabel(r.on_date, r.start_time, r.end_time)}`,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
