import { cn } from '../brand';
import { formatDate, formatDateTime } from '../payments/format';
import { JOURNEY_STAGE_LABELS } from '../../lib/purchases';
import { CALL_KIND_LABELS, isCallLate, outcomeLabel } from '../../lib/calls';
import { presentationLabel } from '../../lib/booking';
import { PACKAGE_STARTED_LABEL, paidToStartText } from '../../lib/package';
import type { PurchaseRow } from '../../lib/services/purchases';

// The pieces of one purchase row, shared by the Purchases page and the Purchases section of a client's page.

/** Where the purchase stands now, in words. */
export function stageText(r: PurchaseRow): string {
  // An old purchase: nothing runs until a super admin marks the report presentation done.
  if (r.before_system && !r.presentation) return 'Before the system';
  if (r.status === 'not_paid') return JOURNEY_STAGE_LABELS.payment;
  if (r.status !== 'paid') return '—';
  if (r.current_stage === 'assessment') {
    return r.assessment_progress === 'in_progress' ? 'Assessment started' : 'Assessment not started';
  }
  if (r.pkg.started) return PACKAGE_STARTED_LABEL;
  return r.current_stage ? JOURNEY_STAGE_LABELS[r.current_stage] : 'All done';
}

/** The time a row is listed by: the latest try while unpaid, else the paid time. */
export function rowTime(r: PurchaseRow): string {
  return r.status === 'not_paid' ? r.last_tried_at : r.paid_at ?? r.created_at;
}

export function triesText(n: number): string {
  return `${n} ${n === 1 ? 'try' : 'tries'}`;
}

/**
 * The booked report presentation (step 4: counsellor, date and time), "Presentation done <date>" once marked
 * (step 5), and the Package call's result once it is closed (an open one shows in the Call column).
 */
export function PresentationLine({ r }: { r: PurchaseRow }) {
  if (!r.presentation) return null;
  const p = r.presentation;
  return (
    <>
      <span className="block text-[12px] font-medium text-teal">
        {p.done_at
          ? `Presentation done ${formatDate(p.done_at)}${p.counsellor_name ? ` by ${p.counsellor_name}` : ''}`
          : `Presentation: ${p.counsellor_name ?? 'Counsellor'}, ${presentationLabel(p.on_date, p.start_time, p.end_time)}`}
      </span>
      {r.package_call?.status === 'closed' && r.package_call.outcome && !r.pkg.started && (
        <span className="block text-[12px] font-medium text-ink">Package call: {outcomeLabel('package', r.package_call.outcome)}</span>
      )}
      {!r.pkg.started && r.pkg.paid_paise > 0 && r.pkg.start_paise !== null && (
        <span className="block text-[12px] font-medium text-ink">Package: {paidToStartText(r.pkg.paid_paise, r.pkg.start_paise).toLowerCase()}</span>
      )}
    </>
  );
}

/** The open call and its due time; coral-deep when late. */
export function CallDue({ r, now }: { r: PurchaseRow; now: Date }) {
  if (!r.open_call) return <span className="text-ink-muted">—</span>;
  const late = isCallLate(r.open_call.due_at, now);
  return (
    <span className={cn('block', late && 'font-semibold text-coral-deep')}>
      {CALL_KIND_LABELS[r.open_call.kind]}
      <span className={cn('block text-[12px]', late ? 'text-coral-deep' : 'text-ink-muted')}>
        {late ? 'Late · ' : 'Due '}
        {formatDateTime(r.open_call.due_at)}
      </span>
    </span>
  );
}
