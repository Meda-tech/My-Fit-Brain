import 'server-only';
import { PAGE_SIZE, type PaymentFilters, type PaymentType } from '../payment-filters';
import { exportPayments, listPayments, type PaymentListRow, type ReceivedTotal } from './payments';
import { exportPackagePayments, listPackagePayments, type PackagePaymentRow } from './packages';

// The three lists of the Payments page (All · Assessment payments · Package payments) as one kind of row. The two
// kinds of payment stay in their own tables (payments, package_payments) and are read by their own services under
// the staff member's own rights; the All list puts both in one order here, newest first. No SQL.

export type PaymentEntry = { kind: 'assessment'; row: PaymentListRow } | { kind: 'package'; row: PackagePaymentRow };

const newestFirst = (a: PaymentEntry, b: PaymentEntry) => (a.row.created_at < b.row.created_at ? 1 : a.row.created_at > b.row.created_at ? -1 : 0);

const add = (a: ReceivedTotal | null, b: ReceivedTotal | null): ReceivedTotal | null =>
  a && b ? { paise: a.paise + b.paise, count: a.count + b.count } : (a ?? b);

/**
 * One page of a list. `received`: also add up the money received in the whole filtered list (asked only when the
 * list is cut by a filter or a search; without one the summary cards already say it).
 */
export async function listPaymentEntries(
  type: PaymentType,
  filters: PaymentFilters,
  received: boolean
): Promise<{ entries: PaymentEntry[]; total: number; received: ReceivedTotal | null }> {
  if (type === 'assessment') {
    const list = await listPayments(filters, { received });
    return { entries: list.rows.map((row) => ({ kind: 'assessment', row })), total: list.total, received: list.received };
  }
  if (type === 'package') {
    const list = await listPackagePayments(filters, { received });
    return { entries: list.rows.map((row) => ({ kind: 'package', row })), total: list.total, received: list.received };
  }
  // All: each table gives its rows from the newest down to the end of this page; together, in one order, the page is
  // the slice at its place.
  const [assessments, packages] = await Promise.all([
    listPayments(filters, { received, fromStart: true }),
    listPackagePayments(filters, { received, fromStart: true }),
  ]);
  const entries: PaymentEntry[] = [
    ...assessments.rows.map((row) => ({ kind: 'assessment' as const, row })),
    ...packages.rows.map((row) => ({ kind: 'package' as const, row })),
  ].sort(newestFirst);
  return {
    entries: entries.slice((filters.page - 1) * PAGE_SIZE, filters.page * PAGE_SIZE),
    total: assessments.total + packages.total,
    received: add(assessments.received, packages.received),
  };
}

/** Every payment of a list matching the filters, newest first, for the Excel export. */
export async function exportPaymentEntries(type: PaymentType, filters: Omit<PaymentFilters, 'page'>): Promise<PaymentEntry[]> {
  const [assessments, packages] = await Promise.all([
    type === 'package' ? [] : exportPayments(filters),
    type === 'assessment' ? [] : exportPackagePayments(filters),
  ]);
  return [
    ...assessments.map((row) => ({ kind: 'assessment' as const, row })),
    ...packages.map((row) => ({ kind: 'package' as const, row })),
  ].sort(newestFirst);
}
