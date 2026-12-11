import { OFFLINE_METHODS, OFFLINE_METHOD_LABELS, type OfflineMethod } from './offline-payments';

// The Payments page in one place: its three lists (All · Assessment payments · Package payments), what each can be
// filtered by, and how the address carries the choice. Pure (no database): used by the page, the filter sheet in the
// browser, the Excel export and the services, so they always agree.

/** The three lists of the Payments page. */
export type PaymentType = 'all' | 'assessment' | 'package';
export const PAYMENT_TYPES: { id: PaymentType; label: string; short: string }[] = [
  { id: 'all', label: 'All', short: 'All' },
  { id: 'assessment', label: 'Assessment payments', short: 'Assessment' },
  { id: 'package', label: 'Package payments', short: 'Package' },
];

/**
 * Where an assessment purchase stands, in the words the calling team uses. One stage per row:
 * paid but nobody logged in with the number yet → logged in but not started → in progress → completed;
 * or the payment was never made; or the purchase is (to be) refunded; or an offline payment was cancelled.
 */
export type PaymentStage = 'not_logged_in' | 'not_started' | 'in_progress' | 'completed' | 'not_paid' | 'refund_needed' | 'refunded' | 'cancelled';
export const PAYMENT_STAGES: PaymentStage[] = ['not_logged_in', 'not_started', 'in_progress', 'completed', 'not_paid', 'refund_needed', 'refunded', 'cancelled'];

/** The status filters: every stage, plus "Paid" (all money received: paid and not refunded, any stage). */
export type PaymentList = 'paid' | PaymentStage;
export const PAYMENT_LISTS: PaymentList[] = ['paid', ...PAYMENT_STAGES];

export const STAGE_LABELS: Record<PaymentList | 'all', string> = {
  all: 'All',
  paid: 'Paid',
  not_logged_in: 'Paid, not logged in',
  not_started: 'Logged in, not started',
  in_progress: 'In progress',
  completed: 'Completed',
  not_paid: 'Payment not made',
  refund_needed: 'Refund needed',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
};

/** Statuses about the money only: what a package payment can be (it has no assessment and no cancel). */
export const PACKAGE_STATUSES: PaymentList[] = ['paid', 'not_paid', 'refund_needed', 'refunded'];
/** The All list: the money statuses of both kinds (Cancelled exists for manual assessment payments only). */
export const SHARED_STATUSES: PaymentList[] = ['paid', 'not_paid', 'refund_needed', 'refunded', 'cancelled'];
/** Where the client is with the assessment: only an assessment payment has these. */
const ASSESSMENT_ONLY: PaymentList[] = ['not_logged_in', 'not_started', 'in_progress', 'completed'];

/** The statuses a list can be filtered by. */
export function statusesFor(type: PaymentType): PaymentList[] {
  return type === 'assessment' ? PAYMENT_LISTS : type === 'package' ? PACKAGE_STATUSES : SHARED_STATUSES;
}

/** Method filter: Razorpay (any method inside the checkout), or one of the offline methods. */
// 'manual' = every payment recorded by staff (provider 'offline'), whatever its method.
export type PaymentMethodFilter = 'razorpay' | 'manual' | OfflineMethod;
export const PAYMENT_METHOD_FILTERS: { id: PaymentMethodFilter | 'all'; label: string }[] = [
  { id: 'all', label: 'All methods' },
  { id: 'razorpay', label: 'Razorpay' },
  { id: 'manual', label: 'Manual' },
  ...OFFLINE_METHODS.map((m) => ({ id: m, label: OFFLINE_METHOD_LABELS[m] })),
];

export type PaymentPeriod = 'all' | 'today' | '7d' | '30d' | 'month';
export const PAYMENT_PERIODS: { id: PaymentPeriod; label: string }[] = [
  { id: 'all', label: 'All time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
];

export interface PaymentFilters {
  status: PaymentList | 'all';
  /** A ready period, or 'all' when own dates (from / to) are set. */
  period: PaymentPeriod;
  method: PaymentMethodFilter | 'all';
  /** Own dates in India time, YYYY-MM-DD, both inclusive ('' = open). */
  from: string;
  to: string;
  q: string;
  page: number;
}

export const NO_FILTERS: PaymentFilters = { status: 'all', period: 'all', method: 'all', from: '', to: '', q: '', page: 1 };

export const PAGE_SIZE = 50;

/** A YYYY-MM-DD that exists, or ''. */
export function cleanDate(text: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '');
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? text! : '';
}

/** Start of the period in India time, as an ISO timestamp (null = all time). */
export function periodStart(period: PaymentPeriod, now = new Date()): string | null {
  if (period === 'all') return null;
  const ist = new Date(now.getTime() + 330 * 60_000); // UTC+5:30, read with getUTC*
  const midnight = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - 330 * 60_000;
  if (period === 'today') return new Date(midnight(ist)).toISOString();
  if (period === 'month') return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - 330 * 60_000).toISOString();
  const days = period === '7d' ? 7 : 30;
  return new Date(midnight(ist) - (days - 1) * 86_400_000).toISOString();
}

/**
 * The dates a list is cut to, as ISO timestamps (start inclusive, end exclusive; null = open). Own dates win over a
 * ready period. Both are read on the same date: the date paid, or the date tried when the payment was not made.
 */
export function dateBounds(filters: Pick<PaymentFilters, 'period' | 'from' | 'to'>, now = new Date()): { start: string | null; end: string | null } {
  if (filters.from || filters.to) {
    return {
      start: filters.from ? new Date(`${filters.from}T00:00:00+05:30`).toISOString() : null,
      end: filters.to ? new Date(new Date(`${filters.to}T00:00:00+05:30`).getTime() + 86_400_000).toISOString() : null,
    };
  }
  return { start: periodStart(filters.period, now), end: null };
}

/**
 * The list and filters an address asks for. Anything not allowed falls back to "no filter": a status the list does
 * not have, a date that does not exist. `get` reads one value of the address (the page's searchParams or a URL's).
 */
export function readPaymentFilters(get: (key: string) => string | string[] | null | undefined): { type: PaymentType; filters: PaymentFilters } {
  const text = (key: string) => {
    const v = get(key);
    return typeof v === 'string' ? v : '';
  };
  const status = text('status');
  let type: PaymentType = PAYMENT_TYPES.some((t) => t.id === text('type')) ? (text('type') as PaymentType) : 'all';
  // A link made before the three lists (no type in it) to one of the assessment lists still opens that list.
  if (!text('type') && (ASSESSMENT_ONLY as string[]).includes(status)) type = 'assessment';
  const from = cleanDate(text('from'));
  const to = cleanDate(text('to'));
  return {
    type,
    filters: {
      status: (statusesFor(type) as string[]).includes(status) ? (status as PaymentList) : 'all',
      period: !from && !to && PAYMENT_PERIODS.some((p) => p.id === text('period')) ? (text('period') as PaymentPeriod) : 'all',
      method: PAYMENT_METHOD_FILTERS.some((m) => m.id === text('method')) ? (text('method') as PaymentMethodFilter | 'all') : 'all',
      from,
      to,
      q: text('q').slice(0, 80),
      page: Math.max(1, Number.parseInt(text('page') || '1', 10) || 1),
    },
  };
}

/** The address of a list with these filters (the plain `/payments` is All with no filter). */
export function paymentsHref(type: PaymentType, filters: Partial<PaymentFilters> = {}, path = '/payments'): string {
  const f = { ...NO_FILTERS, ...filters };
  const params = new URLSearchParams();
  if (type !== 'all') params.set('type', type);
  if (f.status !== 'all' && statusesFor(type).includes(f.status)) params.set('status', f.status);
  if (f.method !== 'all') params.set('method', f.method);
  if (f.from || f.to) {
    if (f.from) params.set('from', f.from);
    if (f.to) params.set('to', f.to);
  } else if (f.period !== 'all') params.set('period', f.period);
  if (f.q) params.set('q', f.q);
  if (f.page > 1) params.set('page', String(f.page));
  const qs = params.toString();
  return `${path}${qs ? `?${qs}` : ''}`;
}

const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** "This month" · "1 Nov 2026 – 30 Nov 2026" · "From 1 Nov 2026" · "Up to 30 Nov 2026"; null when no date is set. */
export function dateLabel(filters: Pick<PaymentFilters, 'period' | 'from' | 'to'>): string | null {
  if (filters.from && filters.to) return filters.from === filters.to ? dayLabel(filters.from) : `${dayLabel(filters.from)} – ${dayLabel(filters.to)}`;
  if (filters.from) return `From ${dayLabel(filters.from)}`;
  if (filters.to) return `Up to ${dayLabel(filters.to)}`;
  return filters.period === 'all' ? null : (PAYMENT_PERIODS.find((p) => p.id === filters.period)?.label ?? null);
}

export interface ActiveFilter {
  key: 'status' | 'method' | 'date';
  label: string;
  /** The same filters without this one (first page). */
  without: PaymentFilters;
}

/** The filters in use (search is not one of them: it has its own box), each with what is left when it is removed. */
export function activeFilters(filters: PaymentFilters): ActiveFilter[] {
  const base = { ...filters, page: 1 };
  const out: ActiveFilter[] = [];
  if (filters.status !== 'all') out.push({ key: 'status', label: STAGE_LABELS[filters.status], without: { ...base, status: 'all' } });
  if (filters.method !== 'all') {
    out.push({ key: 'method', label: PAYMENT_METHOD_FILTERS.find((m) => m.id === filters.method)?.label ?? filters.method, without: { ...base, method: 'all' } });
  }
  const date = dateLabel(filters);
  if (date) out.push({ key: 'date', label: date, without: { ...base, period: 'all', from: '', to: '' } });
  return out;
}

/** True when the list is cut by anything (a filter or a search). */
export function isFiltered(filters: PaymentFilters): boolean {
  return activeFilters(filters).length > 0 || !!filters.q;
}
