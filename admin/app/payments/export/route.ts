import { requireStaff } from '../../../lib/auth';
import { canViewPayments, type PaymentListRow } from '../../../lib/services/payments';
import type { PackagePaymentRow } from '../../../lib/services/packages';
import { exportPaymentEntries, type PaymentEntry } from '../../../lib/services/payment-entries';
import { readPaymentFilters, type PaymentType } from '../../../lib/payment-filters';
import { PACKAGE_PAYMENT_STATE_LABELS, packagePaymentState } from '../../../lib/package';
import { buildXlsx, type XlsxCell } from '../../../lib/xlsx';
import { paymentSummaryFields } from '../../../lib/payment-fields';
import { formatDateTime, paymentMethodLabel, paymentReference } from '../../../components/payments/format';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// The list on screen as an Excel file for the calling and accounts teams: the list chosen at the top of Payments
// (All · Assessment payments · Package payments) with the same search and filters (status, method, dates). Super
// admins and coordinators only; the database gives each what they may see. Built on request; nothing is stored.

type Column<T> = { header: string; width: number; value: (p: T) => XlsxCell };

const ASSESSMENT_COLUMNS: Column<PaymentListRow>[] = [
  // The first five are shared with the Google Sheets sync (lib/payment-fields.ts).
  { header: 'Status', width: 22, value: (p) => paymentSummaryFields(p).status },
  { header: 'Payment', width: 15, value: (p) => paymentSummaryFields(p).payment },
  { header: 'Assessment', width: 15, value: (p) => paymentSummaryFields(p).assessment },
  { header: 'Name', width: 24, value: (p) => paymentSummaryFields(p).name },
  { header: 'Mobile (paid for)', width: 17, value: (p) => paymentSummaryFields(p).mobile },
  { header: 'Email', width: 28, value: (p) => (p.client ?? p.registered)?.email ?? '' },
  { header: 'Gender', width: 10, value: (p) => (p.client ?? p.registered)?.gender ?? '' },
  { header: 'Age', width: 6, value: (p) => (p.client ?? p.registered)?.age ?? p.age_stop?.age ?? null },
  { header: 'City', width: 14, value: (p) => (p.client ?? p.registered)?.city ?? '' },
  { header: 'State', width: 14, value: (p) => (p.client ?? p.registered)?.state ?? '' },
  { header: 'Assessment name', width: 26, value: (p) => p.test_name },
  { header: 'Report ID', width: 18, value: (p) => p.attempt?.report_id ?? '' },
  { header: 'Amount (₹)', width: 11, value: (p) => p.amount_paise / 100 },
  { header: 'Method', width: 18, value: (p) => paymentMethodLabel(p) },
  { header: 'Reference ID', width: 24, value: (p) => paymentReference(p) },
  { header: 'Proof', width: 40, value: (p) => p.proof_url ?? '' },
  { header: 'Recorded by', width: 20, value: (p) => p.recorded_by_name ?? '' },
  { header: 'Note', width: 30, value: (p) => p.note ?? '' },
  { header: 'Created (checkout opened / recorded)', width: 20, value: (p) => formatDateTime(p.created_at) },
  { header: 'Paid at', width: 20, value: (p) => (p.paid_at ? formatDateTime(p.paid_at) : '') },
  { header: 'Logged in at', width: 20, value: (p) => (p.claimed_at ? formatDateTime(p.claimed_at) : '') },
  { header: 'Assessment started', width: 20, value: (p) => (p.attempt?.started_at ? formatDateTime(p.attempt.started_at) : '') },
  { header: 'Assessment completed', width: 20, value: (p) => (p.attempt?.completed_at ? formatDateTime(p.attempt.completed_at) : '') },
  { header: 'Paid later', width: 10, value: (p) => (p.paid_later ? 'Yes' : '') },
  { header: 'Why the payment failed', width: 30, value: (p) => p.failure_reason ?? '' },
  { header: 'Cancelled at', width: 20, value: (p) => (p.cancelled_at ? formatDateTime(p.cancelled_at) : '') },
  { header: 'Cancelled by', width: 20, value: (p) => p.cancelled_by_name ?? '' },
  { header: 'Cancel reason', width: 30, value: (p) => p.cancel_reason ?? '' },
  { header: 'Razorpay payment ID', width: 22, value: (p) => (p.provider === 'razorpay' ? (p.provider_payment_id ?? '') : '') },
  { header: 'Razorpay order ID', width: 24, value: (p) => (p.provider === 'razorpay' ? p.provider_order_id : '') },
  { header: 'Our reference', width: 38, value: (p) => p.id },
];

const packageStatus = (p: PackagePaymentRow) => PACKAGE_PAYMENT_STATE_LABELS[packagePaymentState(p)];

const PACKAGE_COLUMNS: Column<PackagePaymentRow>[] = [
  { header: 'Status', width: 16, value: packageStatus },
  { header: 'Name', width: 24, value: (p) => p.client_name ?? 'Not registered yet' },
  { header: 'Mobile', width: 17, value: (p) => p.phone },
  { header: 'Package', width: 24, value: (p) => p.package_name },
  { header: 'Sessions', width: 9, value: (p) => p.sessions },
  { header: 'Amount (₹)', width: 11, value: (p) => p.amount_paise / 100 },
  { header: 'Method', width: 18, value: (p) => paymentMethodLabel(p) },
  { header: 'Reference ID', width: 24, value: (p) => paymentReference(p) },
  { header: 'Proof', width: 40, value: (p) => p.proof_url ?? '' },
  { header: 'Recorded by', width: 20, value: (p) => p.recorded_by_name ?? '' },
  { header: 'Accounts check', width: 15, value: (p) => (p.provider === 'offline' ? (p.accounts_check === 'checked' ? 'Checked' : 'Pending') : '') },
  { header: 'Note', width: 30, value: (p) => p.note ?? '' },
  { header: 'Coordinator', width: 20, value: (p) => p.coordinator_name ?? '' },
  { header: 'Created (checkout opened / recorded)', width: 20, value: (p) => formatDateTime(p.created_at) },
  { header: 'Paid at', width: 20, value: (p) => (p.paid_at ? formatDateTime(p.paid_at) : '') },
  { header: 'Why the payment failed', width: 30, value: (p) => p.failure_reason ?? '' },
  { header: 'Razorpay payment ID', width: 22, value: (p) => (p.provider === 'razorpay' ? (p.provider_payment_id ?? '') : '') },
  { header: 'Razorpay order ID', width: 24, value: (p) => (p.provider === 'razorpay' ? p.provider_order_id : '') },
  { header: 'Our reference', width: 38, value: (p) => p.id },
];

// The All list: what both kinds of payment have, in one sheet.
const ALL_COLUMNS: Column<PaymentEntry>[] = [
  { header: 'Type', width: 12, value: (e) => (e.kind === 'assessment' ? 'Assessment' : 'Package') },
  { header: 'Status', width: 16, value: (e) => (e.kind === 'assessment' ? paymentSummaryFields(e.row).payment : packageStatus(e.row)) },
  { header: 'Name', width: 24, value: (e) => (e.kind === 'assessment' ? paymentSummaryFields(e.row).name : (e.row.client_name ?? 'Not registered yet')) },
  { header: 'Mobile', width: 17, value: (e) => e.row.phone },
  { header: 'Payment for', width: 26, value: (e) => (e.kind === 'assessment' ? e.row.test_name : `${e.row.package_name}, ${e.row.sessions} sessions`) },
  { header: 'Report ID', width: 18, value: (e) => (e.kind === 'assessment' ? (e.row.attempt?.report_id ?? '') : '') },
  { header: 'Amount (₹)', width: 11, value: (e) => e.row.amount_paise / 100 },
  { header: 'Method', width: 18, value: (e) => paymentMethodLabel(e.row) },
  { header: 'Reference ID', width: 24, value: (e) => paymentReference(e.row) },
  { header: 'Proof', width: 40, value: (e) => e.row.proof_url ?? '' },
  { header: 'Recorded by', width: 20, value: (e) => e.row.recorded_by_name ?? '' },
  { header: 'Note', width: 30, value: (e) => e.row.note ?? '' },
  { header: 'Created (checkout opened / recorded)', width: 20, value: (e) => formatDateTime(e.row.created_at) },
  { header: 'Paid at', width: 20, value: (e) => (e.row.paid_at ? formatDateTime(e.row.paid_at) : '') },
  { header: 'Razorpay payment ID', width: 22, value: (e) => (e.row.provider === 'razorpay' ? (e.row.provider_payment_id ?? '') : '') },
  { header: 'Razorpay order ID', width: 24, value: (e) => (e.row.provider === 'razorpay' ? e.row.provider_order_id : '') },
  { header: 'Our reference', width: 38, value: (e) => e.row.id },
];

function sheet(type: PaymentType, entries: PaymentEntry[]): { columns: { header: string; width: number }[]; rows: XlsxCell[][] } {
  const table = <T,>(columns: Column<T>[], rows: T[]) => ({
    columns: columns.map(({ header, width }) => ({ header, width })),
    rows: rows.map((r) => columns.map((c) => c.value(r))),
  });
  if (type === 'assessment') return table(ASSESSMENT_COLUMNS, entries.flatMap((e) => (e.kind === 'assessment' ? [e.row] : [])));
  if (type === 'package') return table(PACKAGE_COLUMNS, entries.flatMap((e) => (e.kind === 'package' ? [e.row] : [])));
  return table(ALL_COLUMNS, entries);
}

const SHEET_NAMES: Record<PaymentType, string> = { all: 'Payments', assessment: 'Assessment payments', package: 'Package payments' };

export async function GET(request: Request) {
  const { profile } = await requireStaff();
  if (!canViewPayments(profile.role)) return new Response('Not allowed', { status: 403 });

  const sp = new URL(request.url).searchParams;
  const { type, filters } = readPaymentFilters((key) => sp.get(key));

  let entries: PaymentEntry[];
  try {
    entries = await exportPaymentEntries(type, filters);
  } catch (err) {
    console.error('Payments export failed:', err);
    return new Response('The export could not be prepared.', { status: 500 });
  }

  const file = buildXlsx({ name: SHEET_NAMES[type], ...sheet(type, entries) });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const dashed = (text: string) => text.replace(/_/g, '-');
  const name = [
    type === 'all' ? 'payments' : `${type}-payments`,
    filters.status !== 'all' && dashed(filters.status),
    filters.method !== 'all' && dashed(filters.method),
    filters.period !== 'all' && filters.period,
    (filters.from || filters.to) && `${filters.from || 'start'}-to-${filters.to || 'today'}`,
    filters.q && 'search',
    today,
  ]
    .filter(Boolean)
    .join('-');

  return new Response(new Uint8Array(file), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}.xlsx"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
