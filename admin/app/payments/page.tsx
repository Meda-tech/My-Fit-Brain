import Link from 'next/link';
import { redirect } from 'next/navigation';
import { CircleAlert, ClipboardList, CreditCard, HandCoins, IndianRupee, Package, PhoneCall, SearchX, ShoppingCart } from 'lucide-react';
import { requireStaff } from '../../lib/auth';
import { AdminShell } from '../../components/AdminShell';
import { PageHeader } from '../../components/PageHeader';
import { PaymentsTable } from '../../components/payments/PaymentsTable';
import { PaymentFilterBar } from '../../components/payments/PaymentFilterBar';
import { ExportDialog } from '../../components/payments/ExportDialog';
import { PaymentKindSwitch } from '../../components/payments/PaymentKindSwitch';
import { formatAmount } from '../../components/payments/format';
import { canViewPayments, paymentSummary, type PaymentSummary, type ReceivedTotal } from '../../lib/services/payments';
import { packagePaymentSummary, type PackagePaymentSummary } from '../../lib/services/packages';
import { listPaymentEntries } from '../../lib/services/payment-entries';
import {
  PAGE_SIZE,
  PAYMENT_TYPES,
  STAGE_LABELS,
  activeFilters,
  isFiltered,
  paymentsHref,
  readPaymentFilters,
  statusesFor,
  type PaymentFilters,
  type PaymentList,
  type PaymentType,
} from '../../lib/payment-filters';
import { ButtonLink, Card, cn } from '../../components/brand';

export const dynamic = 'force-dynamic';

function Metric({ label, value, detail, icon, href }: { label: string; value: string; detail?: string; icon: React.ReactNode; href?: string }) {
  const card = (
    <Card className={cn('flex h-full items-center gap-4 p-4 sm:p-5', href && 'transition-colors hover:border-teal')}>
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-mist text-teal sm:h-12 sm:w-12">{icon}</div>
      <div className="min-w-0">
        <p className="text-[14px] font-medium text-ink-muted">{label}</p>
        <p className="mt-0.5 font-heading text-[22px] font-semibold leading-tight text-teal sm:text-[24px]">{value}</p>
        {detail && <p className="mt-0.5 text-[13px] text-ink-muted">{detail}</p>}
      </div>
    </Card>
  );
  return href ? (
    <Link href={href} className="block rounded-card">
      {card}
    </Link>
  ) : (
    card
  );
}

const payments = (n: number) => `${n} ${n === 1 ? 'payment' : 'payments'}`;
const ICON = { size: 22, strokeWidth: 2, 'aria-hidden': true } as const;

/** How many payments a status of this list has (all time), for the filter sheet. */
function statusCount(type: PaymentType, status: PaymentList, a: PaymentSummary, p: PackagePaymentSummary): number {
  const assessment = status === 'paid' ? a.paidCount : a.stages[status];
  const pack = status === 'paid' ? p.paidCount : status === 'not_paid' ? p.notPaid : status === 'refund_needed' ? p.refundNeeded : status === 'refunded' ? p.refunded : 0;
  return type === 'assessment' ? assessment : type === 'package' ? pack : assessment + pack;
}

const DESCRIPTIONS: Record<PaymentType, string> = {
  all: 'Every payment in one list: assessments and packages, Razorpay and manual.',
  assessment: 'Assessment payments: Razorpay, and manual payments recorded by the team.',
  package: 'Package payments: Razorpay and manual, also the part payments.',
};
// A coordinator sees every assessment payment, and the package payments of their own clients (the database decides).
const COORDINATOR_DESCRIPTIONS: Record<PaymentType, string> = {
  all: 'Every assessment payment, and the package payments of your own clients.',
  assessment: DESCRIPTIONS.assessment,
  package: 'Package payments of your own clients.',
};

// Payments, for the accounts and calling teams: three lists (All · Assessment payments · Package payments), money
// cards for the list on screen, one search and one Filters button, one table. Super admins and coordinators only;
// the database decides what each sees (a coordinator: every assessment payment, and the package payments of their
// own clients up to the handover to CRM).
export default async function PaymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { profile } = await requireStaff();
  // Super admins and coordinators only (RLS enforces the same).
  if (!canViewPayments(profile.role)) redirect('/dashboard');

  const sp = await searchParams;
  const { type, filters } = readPaymentFilters((key) => sp[key]);
  const filtered = isFiltered(filters);
  // One wave: the list, and both summaries (the cards, the counts in the filter sheet, the refund notes).
  const [{ entries, total, received: filteredReceived }, a, p] = await Promise.all([
    listPaymentEntries(type, filters, filtered),
    paymentSummary(),
    packagePaymentSummary(),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const href = (patch: Partial<PaymentFilters>, to: PaymentType = type) => paymentsHref(to, { ...filters, page: 1, ...patch });
  const bothPaise = a.receivedPaise + p.receivedPaise;
  const bothCount = a.paidCount + p.paidCount;
  // What the list on screen received: every page of it. Without a filter the cards' numbers are the answer.
  const all: ReceivedTotal =
    type === 'assessment' ? { paise: a.receivedPaise, count: a.paidCount } : type === 'package' ? { paise: p.receivedPaise, count: p.paidCount } : { paise: bothPaise, count: bothCount };
  const received = filteredReceived ?? all;

  const list = PAYMENT_TYPES.find((t) => t.id === type)!;
  const listName = type === 'all' ? 'All payments' : list.label;
  const cuts = [...(filters.q ? [`Search: ${filters.q}`] : []), ...activeFilters(filters).map((f) => f.label)];
  const coordinator = profile.role === 'coordinator';

  return (
    <AdminShell fullName={profile.full_name} role={profile.role}>
      <PageHeader
        title="Payments"
        description={(coordinator ? COORDINATOR_DESCRIPTIONS : DESCRIPTIONS)[type]}
        actions={<ExportDialog href={paymentsHref(type, { ...filters, page: 1 }, '/payments/export')} list={listName} cuts={cuts} count={total} />}
      />

      <PaymentKindSwitch current={type} filters={filters} />

      {/* Money cards for the list on screen: all time, whatever the filters (the list's own total is in its heading). */}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
        {type === 'all' && (
          <>
            <Metric
              label="Received"
              value={formatAmount(bothPaise)}
              detail={`${payments(bothCount)} · ${formatAmount(a.receivedThisMonthPaise + p.receivedThisMonthPaise)} this month`}
              icon={<IndianRupee {...ICON} />}
            />
            <Metric
              label="Assessment payments"
              value={formatAmount(a.receivedPaise)}
              detail={payments(a.paidCount)}
              href={paymentsHref('assessment')}
              icon={<ClipboardList {...ICON} />}
            />
            <Metric
              label="Package payments"
              value={formatAmount(p.receivedPaise)}
              detail={payments(p.paidCount)}
              href={paymentsHref('package')}
              icon={<Package {...ICON} />}
            />
            <Metric
              label="Manual payments"
              value={formatAmount(a.manual.paise + p.manual.paise)}
              detail={`${payments(a.manual.count + p.manual.count)} · UPI, bank transfer, other`}
              href={href({ method: 'manual' })}
              icon={<HandCoins {...ICON} />}
            />
          </>
        )}
        {type === 'assessment' && (
          <>
            <Metric
              label="Received"
              value={formatAmount(a.receivedPaise)}
              detail={`${a.paidCount} paid · ${formatAmount(a.receivedThisMonthPaise)} this month`}
              icon={<IndianRupee {...ICON} />}
            />
            <Metric
              label="Paid, not logged in"
              value={String(a.stages.not_logged_in)}
              detail="Call: log in with the number they paid from"
              href={href({ status: 'not_logged_in' })}
              icon={<PhoneCall {...ICON} />}
            />
            <Metric
              label="Logged in, not started"
              value={String(a.stages.not_started)}
              detail="Call: press Start on Home"
              href={href({ status: 'not_started' })}
              icon={<PhoneCall {...ICON} />}
            />
            <Metric
              label="Payment not made"
              value={String(a.stages.not_paid)}
              detail="Tried to pay, did not finish"
              href={href({ status: 'not_paid' })}
              icon={<ShoppingCart {...ICON} />}
            />
          </>
        )}
        {type === 'package' && (
          <>
            <Metric
              label="Received"
              value={formatAmount(p.receivedPaise)}
              detail={`${payments(p.paidCount)} · ${formatAmount(p.receivedThisMonthPaise)} this month`}
              icon={<IndianRupee {...ICON} />}
            />
            <Metric
              label="Razorpay"
              value={formatAmount(p.razorpay.paise)}
              detail={payments(p.razorpay.count)}
              href={href({ method: 'razorpay' })}
              icon={<CreditCard {...ICON} />}
            />
            <Metric
              label="Manual"
              value={formatAmount(p.manual.paise)}
              detail={`${payments(p.manual.count)} · UPI, bank transfer, other`}
              href={href({ method: 'manual' })}
              icon={<HandCoins {...ICON} />}
            />
            <Metric
              label="Payment not made"
              value={String(p.notPaid)}
              detail="Tried to pay, did not finish"
              href={href({ status: 'not_paid' })}
              icon={<ShoppingCart {...ICON} />}
            />
          </>
        )}
      </div>

      {type !== 'package' && a.stages.refund_needed > 0 && (
        <Link
          href={paymentsHref('assessment', { status: 'refund_needed' })}
          className="mb-6 flex min-h-11 items-center gap-3 rounded-card border border-sand bg-cream p-4 text-[14px] text-ink-soft hover:border-teal"
        >
          <CircleAlert size={20} strokeWidth={2} className="shrink-0 text-coral-deep" aria-hidden />
          <span>
            <span className="font-semibold text-coral-deep">
              {a.stages.refund_needed} assessment {a.stages.refund_needed === 1 ? 'refund' : 'refunds'} needed.
            </span>{' '}
            Refund in the Razorpay dashboard, then mark it refunded here.
          </span>
        </Link>
      )}
      {type !== 'assessment' && p.refundNeeded > 0 && (
        <Link
          href={paymentsHref('package', { status: 'refund_needed' })}
          className="mb-6 flex min-h-11 items-center gap-3 rounded-card border border-sand bg-cream p-4 text-[14px] text-ink-soft hover:border-teal"
        >
          <CircleAlert size={20} strokeWidth={2} className="shrink-0 text-coral-deep" aria-hidden />
          <span>
            <span className="font-semibold text-coral-deep">
              {p.refundNeeded} package {p.refundNeeded === 1 ? 'refund' : 'refunds'} needed.
            </span>{' '}
            A payment of more than was left to pay for the package.
          </span>
        </Link>
      )}

      {/* One card: search and Filters, then the list. */}
      <Card className="overflow-hidden">
        <PaymentFilterBar
          type={type}
          filters={filters}
          statuses={[
            { id: 'all', label: 'All', count: null },
            ...statusesFor(type).map((s) => ({ id: s, label: STAGE_LABELS[s], count: statusCount(type, s, a, p) })),
          ]}
        />

        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-sand px-4 py-3 sm:px-5">
          <p className="text-[16px] font-semibold text-teal">{payments(total)}</p>
          {received.count > 0 && (
            <p className="text-[14px] text-ink-muted">
              · {formatAmount(received.paise)} received{received.count !== total ? ` in ${payments(received.count)}` : ''}
            </p>
          )}
        </div>

        {entries.length === 0 ? (
          <div className="p-10 text-center sm:p-12">
            <SearchX size={40} strokeWidth={2} className="mx-auto mb-2 text-teal" aria-hidden />
            <p className="text-[16px] font-medium text-ink">{filtered ? 'No payments match.' : 'No payments yet.'}</p>
            <p className="mt-1 text-[14px] text-ink-muted">
              {filtered ? 'Change the search or the filters to see more.' : 'Payments appear here as soon as someone opens the checkout.'}
            </p>
            {filtered && (
              <ButtonLink href={paymentsHref(type)} variant="secondary" size="sm" className="mt-4">
                Clear search and filters
              </ButtonLink>
            )}
          </div>
        ) : (
          <PaymentsTable entries={entries} type={type} initialSelected={typeof sp.payment === 'string' ? sp.payment : null} />
        )}

        {pages > 1 && (
          <nav aria-label="Pages" className="flex items-center justify-between gap-3 border-t border-sand p-4 text-[14px]">
            {filters.page > 1 ? (
              <ButtonLink href={href({ page: filters.page - 1 })} variant="ghost" size="sm">
                Previous
              </ButtonLink>
            ) : (
              <span />
            )}
            <span className="text-ink-muted">
              Page {filters.page} of {pages}
            </span>
            {filters.page < pages ? (
              <ButtonLink href={href({ page: filters.page + 1 })} variant="ghost" size="sm">
                Next
              </ButtonLink>
            ) : (
              <span />
            )}
          </nav>
        )}
      </Card>
    </AdminShell>
  );
}
