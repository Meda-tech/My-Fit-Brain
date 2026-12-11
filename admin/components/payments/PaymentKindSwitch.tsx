import Link from 'next/link';
import { cn } from '../brand';
import { PAYMENT_TYPES, paymentsHref, statusesFor, type PaymentFilters, type PaymentList, type PaymentType } from '../../lib/payment-filters';

// The three lists of Payments: All · Assessment payments · Package payments. Changing the list keeps the search,
// method and dates in use; a status the other list does not have is dropped.
export function PaymentKindSwitch({ current, filters }: { current: PaymentType; filters: PaymentFilters }) {
  return (
    <nav aria-label="Payment type" className="mb-5 flex w-full gap-1 rounded-full border border-sand bg-white p-1 sm:w-fit">
      {PAYMENT_TYPES.map((t) => (
        <Link
          key={t.id}
          href={paymentsHref(t.id, { ...filters, status: statusesFor(t.id).includes(filters.status as PaymentList) ? filters.status : 'all', page: 1 })}
          aria-current={t.id === current ? 'page' : undefined}
          className={cn(
            'flex min-h-10 flex-1 items-center justify-center whitespace-nowrap rounded-full px-4 text-[14px] font-semibold sm:flex-none',
            t.id === current ? 'bg-teal text-white' : 'text-ink-soft hover:bg-mist hover:text-teal'
          )}
        >
          <span className="sm:hidden">{t.short}</span>
          <span className="hidden sm:inline">{t.label}</span>
        </Link>
      ))}
    </nav>
  );
}
