import { redirect } from 'next/navigation';
import { Package } from 'lucide-react';
import { requireStaff } from '../../lib/auth';
import { AdminShell } from '../../components/AdminShell';
import { PageHeader } from '../../components/PageHeader';
import { Card, cn } from '../../components/brand';
import { CrmFilter } from '../../components/crm/CrmFilter';
import { CRM_NOT_ASSIGNED } from '../../lib/roles';
import { CrmPackagePanel } from '../../components/crm/CrmPackagePanel';
import { PanelHost } from '../../components/panel/PanelHost';
import { PanelLink } from '../../components/panel/PanelLink';
import { formatAmount, formatDate } from '../../components/payments/format';
import { milestoneLabel } from '../../lib/package';
import { presentationLabel } from '../../lib/booking';
import { CALL_KIND_LABELS, dueLabel, isCallLate } from '../../lib/calls';
import { canViewCrm, listCrmPackages, listCrmStaff, type CrmPackageRow } from '../../lib/services/crm';
import { readCrmPanel } from '../../lib/services/crm-panel';
import { loadCrmPanelAction } from './panel-actions';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TH = 'px-4 py-3 font-semibold';
const TD = 'px-4 py-3';

function nextLabel(r: CrmPackageRow): string {
  return milestoneLabel(r.remaining_paise > 0 && r.next_paid_paise !== null ? { session: r.next_session, paid_paise: r.next_paid_paise } : null);
}

/** "3/8". */
function sessionsText(r: CrmPackageRow): string {
  return `${r.sessions_done}/${r.sessions ?? 8}`;
}

/** "Session 2 · Thu, 3 Dec 2026, 10:00–10:30 am" · "Not booked" · "All completed". */
function nextSessionText(r: CrmPackageRow): string {
  if (r.booked) return `Session ${r.booked.session_no} · ${presentationLabel(r.booked.on_date, r.booked.start_time, r.booked.end_time)}`;
  return r.sessions_done >= (r.sessions ?? 8) ? 'All completed' : 'Not booked';
}

// The open CRM call of a package: its name, and Due / Late; a Reminder call made for later says from when it shows.
function OpenCall({ r, now }: { r: CrmPackageRow; now: Date }) {
  const c = r.open_call;
  if (!c) return <span className="text-ink-muted">—</span>;
  const late = isCallLate(c.due_at, now);
  const waiting = new Date(c.shows_at).getTime() > now.getTime();
  return (
    <>
      <span className="font-medium text-ink">{CALL_KIND_LABELS[c.kind]}</span>
      <span className={cn('block text-[12px]', late ? 'font-semibold text-coral-deep' : 'text-ink-muted')}>
        {late ? 'Late · was due ' : waiting ? `From ${dueLabel(c.shows_at, now)} · due ` : 'Due '}
        {dueLabel(c.due_at, now)}
      </span>
    </>
  );
}

// CRM (owner, 2026-11-24): the packages that have started (paid in total reached the start amount), handed over by
// the coordinators. A CRM person sees only their own clients; super admins see all, with a CRM filter. Each row:
// client, phone, package, started on, paid so far, remaining, next milestone, and (CRM sessions step 4, 2026-11-28)
// sessions done ("3/8"), the next session or "Not booked", and the open call. A row opens a right-side panel with the
// package journey (Sessions 1–8: Book session, Reschedule, locked sessions with the amount needed; CRM sessions step 1,
// 2026-11-28) and the package payments with their proof links. Nothing from the assessment is shown: the database gives
// a CRM login only these fields (crm_packages()), the sessions (crm_package_sessions()) and the package payments of
// their own clients.
export default async function CrmPage({ searchParams }: { searchParams: Promise<{ crm?: string; open?: string }> }) {
  const { profile } = await requireStaff();
  if (!canViewCrm(profile.role)) redirect('/dashboard');
  const sp = await searchParams;
  const superAdmin = profile.role === 'super_admin';
  const crmFilter = superAdmin && sp.crm && (UUID.test(sp.crm) || sp.crm === CRM_NOT_ASSIGNED) ? sp.crm : '';

  // The panel is in the address only after a reload, a link from another page (My tasks) or a save: a row opened on
  // this page is loaded by PanelHost, without this page.
  const openId = sp.open && UUID.test(sp.open) ? sp.open : null;
  const list = listCrmPackages();
  const [all, staff, panel] = await Promise.all([list, superAdmin ? listCrmStaff() : Promise.resolve([]), openId ? readCrmPanel(openId, list) : null]);
  const rows = all.filter((r) => !crmFilter || (crmFilter === CRM_NOT_ASSIGNED ? !r.crm_id : r.crm_id === crmFilter));

  const now = new Date();
  const href = (openId?: string) => {
    const q = new URLSearchParams();
    if (crmFilter) q.set('crm', crmFilter);
    if (openId) q.set('open', openId);
    return q.size ? `/crm?${q}` : '/crm';
  };

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <PageHeader
        title="CRM"
        description={superAdmin ? 'Every package that has started. Pick a CRM person to see theirs.' : 'The packages of your clients. Open one to book its sessions and see its payments.'}
      />
      {superAdmin && (
        <div className="mb-5">
          <CrmFilter staff={staff} value={crmFilter} showNotAssigned={all.some((r) => !r.crm_id)} />
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="border-b border-sand p-4 sm:p-5">
          <p className="m-0 text-[16px] font-semibold text-teal">
            {rows.length} {rows.length === 1 ? 'package' : 'packages'}
          </p>
        </div>
        {rows.length === 0 ? (
          <div className="p-10 text-center sm:p-12">
            <Package size={40} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
            <p className="text-[16px] font-medium text-ink">No packages have started yet.</p>
            <p className="mt-1 text-[14px] text-ink-muted">A package shows here once the client has paid the start amount.</p>
          </div>
        ) : (
          <>
            {/* Phones, tablets and laptops: cards */}
            <ul className="divide-y divide-sand xl:hidden">
              {rows.map((r) => (
                <li key={r.id} className="relative grid gap-1 p-4 hover:bg-cream has-[a[aria-current=true]]:bg-mist sm:px-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {/* The link covers the whole card. */}
                      <PanelLink href={href(r.id)} id={r.id} label={r.client_name ?? 'Not registered yet'} className="font-semibold text-ink after:absolute after:inset-0">
                        {r.client_name ?? 'Not registered yet'}
                      </PanelLink>
                      <p className="m-0 font-mono text-[12px] text-ink-muted">{r.phone}</p>
                    </div>
                    <span className="shrink-0 rounded-full bg-mist px-2.5 py-0.5 text-[12px] font-semibold leading-4.5 text-teal">{nextLabel(r)}</span>
                  </div>
                  <p className="m-0 text-[14px] text-ink-soft">
                    {r.package_name ?? 'Package'} · Started {formatDate(r.started_at)}
                  </p>
                  <p className="m-0 text-[14px] text-ink">
                    Sessions {sessionsText(r)} · Next: {nextSessionText(r)}
                  </p>
                  <p className="m-0 text-[14px] text-ink">
                    Paid {formatAmount(r.paid_paise)} of {formatAmount(r.total_paise)} · Remaining {formatAmount(r.remaining_paise)}
                  </p>
                  {r.open_call && (
                    <p className="m-0 text-[14px]">
                      <OpenCall r={r} now={now} />
                    </p>
                  )}
                  {superAdmin && <p className="m-0 text-[13px] text-ink-muted">CRM: {r.crm_name ?? 'Not assigned yet'}</p>}
                </li>
              ))}
            </ul>

            {/* Wide screens: table */}
            <div className="hidden overflow-x-auto xl:block">
              <table className="w-full text-left text-[14px]">
                <thead className="bg-cream text-[12px] uppercase tracking-[0.06em] text-ink-muted">
                  <tr>
                    {['Client', 'Phone', 'Package', 'Started on', 'Paid so far', 'Remaining', 'Next milestone', 'Sessions', 'Next session', 'Open call', ...(superAdmin ? ['CRM'] : [])].map((h) => (
                      <th key={h} className={TH}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-sand">
                  {rows.map((r) => (
                    <tr key={r.id} className="relative align-top hover:bg-cream has-[a[aria-current=true]]:bg-mist">
                      <td className={TD}>
                        <PanelLink href={href(r.id)} id={r.id} label={r.client_name ?? 'Not registered yet'} className="font-medium text-ink after:absolute after:inset-0 hover:text-teal">
                          {r.client_name ?? 'Not registered yet'}
                        </PanelLink>
                      </td>
                      <td className={cn(TD, 'whitespace-nowrap font-mono text-[13px]')}>{r.phone}</td>
                      <td className={TD}>{r.package_name ?? 'Package'}</td>
                      <td className={cn(TD, 'whitespace-nowrap')}>{formatDate(r.started_at)}</td>
                      <td className={cn(TD, 'whitespace-nowrap font-medium text-teal')}>{formatAmount(r.paid_paise)}</td>
                      <td className={cn(TD, 'whitespace-nowrap')}>{formatAmount(r.remaining_paise)}</td>
                      <td className={TD}>{nextLabel(r)}</td>
                      <td className={cn(TD, 'whitespace-nowrap font-medium text-ink')}>{sessionsText(r)}</td>
                      <td className={TD}>{nextSessionText(r)}</td>
                      <td className={TD}>
                        <OpenCall r={r} now={now} />
                      </td>
                      {superAdmin && <td className={TD}>{r.crm_name ?? <span className="text-ink-muted">Not assigned yet</span>}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <PanelHost serverId={openId} stamp={now.getTime()} load={loadCrmPanelAction}>
        {panel && (
          <CrmPackagePanel pkg={panel.pkg} payments={panel.payments} sessions={panel.sessions} calls={panel.calls} plans={panel.plans} closeHref={href()} showCrm={superAdmin} now={now} />
        )}
      </PanelHost>
    </AdminShell>
  );
}
