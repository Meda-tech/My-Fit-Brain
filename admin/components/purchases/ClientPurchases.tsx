import Link from 'next/link';
import { ChevronRight, ShoppingBag } from 'lucide-react';
import { Card } from '../brand';
import { PanelLink } from '../panel/PanelLink';
import { PurchaseStatusPill } from './PurchasePills';
import { CallDue, PresentationLine, rowTime, stageText, triesText } from './row-parts';
import { formatAmount, formatDate, formatDateTime, formatTime } from '../payments/format';
import type { PurchaseRow } from '../../lib/services/purchases';
import type { PackagePurchaseRow } from '../../lib/services/packages';

const CAPTION = 'm-0 text-[12px] font-medium uppercase tracking-[0.06em] text-ink-muted';
const ROW = 'flex items-center gap-3 p-4 transition-colors hover:bg-mist/50 sm:px-5';

/**
 * Purchases of one client, newest first: each assessment purchase (or unpaid try) and, right under it, the package
 * bought after it. An assessment row opens the same right-side panel as on Purchases; a package row opens in CRM.
 * Rows come from the staff member's own session: a coordinator sees only their own clients' rows, and package rows
 * are for super admins.
 */
export function ClientPurchases({
  clientId,
  rows,
  packages,
  now,
  emptyText,
}: {
  clientId: string;
  rows: PurchaseRow[];
  packages: PackagePurchaseRow[];
  now: Date;
  emptyText: string;
}) {
  const shown = new Set(rows.map((r) => r.id));
  const packagesOf = (id: string) => packages.filter((p) => p.parent_purchase_id === id);
  // A package whose assessment purchase is not in the list still shows, at the end.
  const loose = packages.filter((p) => !shown.has(p.parent_purchase_id));

  return (
    <Card className="mt-6 overflow-hidden">
      <div className="border-b border-sand p-5">
        <h2 className="flex items-center gap-2 text-[20px] font-semibold text-teal">
          <ShoppingBag size={18} strokeWidth={2} aria-hidden />
          <span>Purchases</span>
        </h2>
      </div>
      {rows.length === 0 && packages.length === 0 ? (
        <p className="p-5 text-[15px] text-ink-muted">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-sand">
          {rows.map((r) => (
            <li key={r.id} className="divide-y divide-sand">
              <PanelLink
                href={`/clients/${clientId}?open=${r.id}`}
                id={r.id}
                label={r.client_name ?? r.phone}
                className={ROW}
                activeClassName="bg-mist"
              >
                <div className="min-w-0 flex-1">
                  <p className={CAPTION}>Assessment</p>
                  <p className="m-0 mt-0.5 text-[15px] font-semibold text-ink">{r.test_name}</p>
                  <p className="m-0 mt-0.5 text-[14px] text-ink-soft">
                    {r.status === 'not_paid'
                      ? `${triesText(r.tries)}, last ${formatDate(rowTime(r))}, ${formatTime(rowTime(r))}`
                      : `${formatAmount(r.amount_paise)} · ${r.paid_at ? `Paid ${formatDateTime(r.paid_at)}` : formatDateTime(r.created_at)} · Now: ${stageText(r)}`}
                  </p>
                  <PresentationLine r={r} />
                  <div className="mt-1 flex flex-wrap items-end gap-x-6 gap-y-1 text-[13px]">
                    <span className="text-ink-muted">Coordinator: {r.coordinator_name ?? 'None yet'}</span>
                    {r.open_call && <CallDue r={r} now={now} />}
                  </div>
                </div>
                <PurchaseStatusPill status={r.status} notInterested={r.not_interested} />
                <ChevronRight size={18} strokeWidth={2} className="shrink-0 text-teal" aria-hidden />
              </PanelLink>
              {packagesOf(r.id).map((p) => (
                <PackageRow key={p.id} p={p} />
              ))}
            </li>
          ))}
          {loose.map((p) => (
            <li key={p.id}>
              <PackageRow p={p} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** A started package: what it is, the amount, paid so far and since when. It opens in CRM, where packages are worked on. */
function PackageRow({ p }: { p: PackagePurchaseRow }) {
  const closed = p.status === 'refunded' || p.status === 'cancelled';
  return (
    <Link href={`/crm?open=${p.id}`} className={ROW}>
      <div className="min-w-0 flex-1">
        <p className={CAPTION}>Package</p>
        <p className="m-0 mt-0.5 text-[15px] font-semibold text-ink">
          {p.package_name ?? 'Counselling package'}
          {p.sessions ? ` · ${p.sessions} sessions` : ''}
        </p>
        <p className="m-0 mt-0.5 text-[14px] text-ink-soft">
          {formatAmount(p.amount_paise)} · paid so far {formatAmount(p.paid_paise)}
          {p.paid_at ? ` · Started ${formatDateTime(p.paid_at)}` : ''}
        </p>
        <p className="m-0 mt-1 text-[13px] text-ink-muted">Opens in CRM</p>
      </div>
      {closed ? (
        <PurchaseStatusPill status={p.status === 'refunded' ? 'refunded' : 'cancelled'} />
      ) : (
        <span className="inline-flex items-center rounded-full bg-mist px-2.5 py-0.5 text-[12px] font-semibold leading-4.5 text-teal">
          {p.paid_paise >= p.amount_paise ? 'Fully paid' : 'Started'}
        </span>
      )}
      <ChevronRight size={18} strokeWidth={2} className="shrink-0 text-teal" aria-hidden />
    </Link>
  );
}
