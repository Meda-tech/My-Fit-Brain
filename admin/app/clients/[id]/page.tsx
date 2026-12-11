import { notFound, redirect } from 'next/navigation';
import { NotebookPen, User } from 'lucide-react';
import { requireStaff } from '../../../lib/auth';
import { limitedHome } from '../../../lib/roles';
import { AdminShell } from '../../../components/AdminShell';
import { PageHeader } from '../../../components/PageHeader';
import { ClientStatusPill } from '../../../components/ClientStatusPill';
import { getClientById } from '../../../lib/services/clients';
import { listClientAttempts } from '../../../lib/services/attempts';
import { AttemptsList } from '../../../components/attempts/AttemptsList';
import { formatDisplayPhone } from '../../../lib/phone';
import { Card, Pill } from '../../../components/brand';
import { OfflinePaymentDialog } from '../../../components/payments/OfflinePaymentDialog';
import { formatAmount } from '../../../components/payments/amount';
import { canViewPayments } from '../../../lib/services/payments';
import { payableQuestionnaires } from '../../../lib/services/offline-payments';
import { ASSESSMENT_PRICE_PAISE, indiaToday } from '../../../lib/offline-payments';
import { canViewSessions, sessionNotesOf } from '../../../lib/services/sessions';
import { SessionNotesList } from '../../../components/sessions/SessionNotesList';
import type { SessionNote } from '../../../lib/sessions';
import { canViewPurchases, getPurchase, listClientPurchases } from '../../../lib/services/purchases';
import { listPackagePurchases } from '../../../lib/services/packages';
import { ClientPurchases } from '../../../components/purchases/ClientPurchases';
import { PurchasePanel } from '../../../components/purchases/PurchasePanel';
import { PanelHost } from '../../../components/panel/PanelHost';
import { loadPurchasePanelAction } from '../../purchases/panel-actions';

export const dynamic = 'force-dynamic';

interface ClientDetailPageProps {
  params: Promise<{
    id: string;
  }>;
  searchParams: Promise<{ open?: string }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const dtClasses = 'text-[12px] font-medium text-ink-muted uppercase tracking-[0.06em]';
const ddClasses = 'mt-0.5 text-[16px] text-ink';

// Server time is UTC once deployed; staff read India time.
function formatIndiaDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', hour12: true, timeZone: 'Asia/Kolkata' });
}

export default async function ClientDetailPage({ params, searchParams }: ClientDetailPageProps) {
  const staff = await requireStaff();
  const { profile } = staff;
  const onlyPage = limitedHome(profile.role);
  if (onlyPage) redirect(onlyPage);
  const [{ id }, sp] = await Promise.all([params, searchParams]);

  const client = await getClientById(id);
  if (!client) {
    notFound();
  }

  const isLinked = !!client.auth_user_id;
  // Offline payments: super admins and coordinators only.
  const canRecordPayment = canViewPayments(profile.role);
  // Session notes: this client's counsellors and super admins only (the database returns none to anyone else).
  const showSessionNotes = canViewSessions(profile.role);
  // Purchases: super admins all, a coordinator their own clients' (the database decides); counsellors none.
  const showPurchases = canViewPurchases(profile.role);
  const superAdmin = profile.role === 'super_admin';
  // A purchase open in the right-side panel (?open=<id>): a reload, a link, or after a save. The database decides
  // whether this staff member may read it, as on Purchases.
  const openId = showPurchases && sp.open && UUID.test(sp.open) ? sp.open : null;
  const now = new Date();
  const [attempts, payable, notesByClient, purchases, packages, opened] = await Promise.all([
    listClientAttempts(client.id),
    canRecordPayment ? payableQuestionnaires() : Promise.resolve([]),
    showSessionNotes ? sessionNotesOf([client.id]) : Promise.resolve(new Map<string, SessionNote[]>()),
    showPurchases ? listClientPurchases(client) : Promise.resolve([]),
    showPurchases ? listPackagePurchases(client) : Promise.resolve([]),
    openId ? getPurchase(openId) : Promise.resolve(null),
  ]);
  const sessionNotes = notesByClient.get(client.id) ?? [];

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <PageHeader
        back={{ href: '/clients', label: 'Back to client records' }}
        eyebrow={
          <>
            <Pill tone="quiet">Client profile</Pill>
            <ClientStatusPill linked={isLinked} />
          </>
        }
        title={client.full_name}
        description={
          <>
            Mobile: <span className="font-mono">{formatDisplayPhone(client.phone)}</span>
          </>
        }
        actions={
          canRecordPayment ? (
            <OfflinePaymentDialog
              clientId={client.id}
              questionnaires={payable}
              price={formatAmount(ASSESSMENT_PRICE_PAISE)}
              today={indiaToday()}
              staffName={profile.full_name}
            />
          ) : undefined
        }
      />

        <Card className="p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-[20px] font-semibold text-teal">
            <User size={18} strokeWidth={2} aria-hidden />
            <span>Client details</span>
          </h2>

          <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className={dtClasses}>Gender</dt>
              <dd className={ddClasses}>{client.gender}</dd>
            </div>
            <div>
              <dt className={dtClasses}>Age</dt>
              <dd className={ddClasses}>{client.age} years</dd>
            </div>
            <div>
              <dt className={dtClasses}>Relationship status</dt>
              <dd className={ddClasses}>{client.marital_status}</dd>
            </div>
            <div>
              <dt className={dtClasses}>Location</dt>
              <dd className={ddClasses}>{[client.city, client.state].filter(Boolean).join(', ') || 'Not specified'}</dd>
            </div>
            <div>
              <dt className={dtClasses}>Email address</dt>
              <dd className={`${ddClasses} wrap-break-word`}>{client.email || 'Not provided'}</dd>
            </div>
            <div>
              <dt className={dtClasses}>Client ID</dt>
              <dd className="mt-0.5 select-all break-all font-mono text-[13px] text-ink-soft">{client.id}</dd>
            </div>
            <div>
              <dt className={dtClasses}>Created by</dt>
              <dd className={ddClasses}>{client.created_by_profile_id
                  ? client.creator_name ?? 'Staff member'
                  : 'Self-registered (phone sign-in)'}</dd>
            </div>
            <div>
              <dt className={dtClasses}>Registered on</dt>
              <dd className={ddClasses}>{formatIndiaDateTime(client.created_at)}</dd>
            </div>
          </dl>
        </Card>

        {showPurchases && (
          <ClientPurchases
            clientId={client.id}
            rows={purchases}
            packages={packages}
            now={now}
            emptyText={superAdmin ? 'No purchases yet.' : 'No purchases to show. You see the purchases of your own clients.'}
          />
        )}

        <AttemptsList attempts={attempts} />

        {/* Session notes (package sessions): only when there are any this staff member may read. */}
        {showSessionNotes && sessionNotes.length > 0 && (
          <Card className="mt-6 p-5 sm:p-6">
            <h2 className="mb-1 flex items-center gap-2 text-[20px] font-semibold text-teal">
              <NotebookPen size={18} strokeWidth={2} aria-hidden />
              <span>Session notes ({sessionNotes.length})</span>
            </h2>
            <p className="mb-4 text-[14px] text-ink-muted">Written by the counsellor when a session is marked done. Only this client&apos;s counsellors and admins see them.</p>
            <SessionNotesList notes={sessionNotes} />
          </Card>
        )}

        {/* A purchase row opens its panel in the browser: only that panel is read, the page stays as it is. */}
        {showPurchases && (
          <PanelHost serverId={openId} stamp={now.getTime()} load={loadPurchasePanelAction.bind(null, 'clients')}>
            {opened && (
              <PurchasePanel
                purchase={opened}
                closeHref={`/clients/${client.id}`}
                now={now}
                canCancelBooking={superAdmin}
                canReschedule={superAdmin || profile.role === 'coordinator'}
              />
            )}
          </PanelHost>
        )}
    </AdminShell>
  );
}
