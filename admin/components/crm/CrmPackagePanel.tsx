import { Check, CheckCircle2, Phone } from 'lucide-react';
import { SidePanel } from '../purchases/SidePanel';
import { JourneyView } from '../purchases/JourneyView';
import { PackagePaymentDialog } from '../packages/PackagePaymentDialog';
import { BookSessionButton } from '../sessions/BookSessionButton';
import { CallDoneButton } from '../calls/CallDoneButton';
import { formatAmount, formatDate, formatDateTime, paymentMethodLabel } from '../payments/format';
import { cn } from '../brand';
import { presentationLabel } from '../../lib/booking';
import { milestoneLabel, type PackagePayment } from '../../lib/package';
import { buildPackageJourney, openPackageCall, type PackageCall, type PackageSession } from '../../lib/sessions';
import { CALL_KIND_LABELS, dueLabel } from '../../lib/calls';
import type { CrmPackageRow } from '../../lib/services/crm';
import type { SessionMarks } from '../../lib/feedback';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 text-[14px]">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="m-0 text-right text-ink">{children}</dd>
    </div>
  );
}

const SUMMARY = 'flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold text-teal';

// One package in a right-side panel (CRM page): the client's name and phone, package · paid so far · remaining, then
// ONE package journey: Sessions 1–8 with Planned (the booked slot) and Actual (marked done), locked sessions with the
// amount still needed, and under each session what happened in time order (booked, rescheduled, done, package
// payments, CRM calls and every call attempt). The call to make now (Welcome, Reminder, Session booking, Instalment)
// sits in a box above the journey with its due time and Mark as call done. "Book session" sits on the next session's
// row, "Reschedule" on a booked one. The milestones and the package payments with their proof links are collapsed
// below. Under each done session: "Session notes ✓" (only that they exist, never their text) and "Feedback ✓ ★4" or
// "Feedback pending" (Session feedback, 2026-11-30). Nothing from the assessment is shown here.
export function CrmPackagePanel({
  pkg,
  payments,
  sessions,
  calls,
  marks,
  closeHref,
  showCrm,
  now,
}: {
  pkg: CrmPackageRow;
  payments: PackagePayment[];
  sessions: PackageSession[];
  calls: PackageCall[];
  /** Per done session: notes exist (never their text) and the feedback or pending. */
  marks: SessionMarks[];
  closeHref: string;
  /** Super admins: who the CRM person is. */
  showCrm: boolean;
  now: Date;
}) {
  const clientLabel = pkg.client_name ?? pkg.phone;
  const next = pkg.remaining_paise > 0 && pkg.next_paid_paise !== null ? { session: pkg.next_session, paid_paise: pkg.next_paid_paise } : null;
  const tasks = buildPackageJourney(
    { sessionsTotal: pkg.sessions ?? 8, totalPaise: pkg.total_paise, paidPaise: pkg.paid_paise, milestones: pkg.milestones, sessions, payments, calls, marks },
    now
  );
  const toCall = openPackageCall(calls, now);
  // After the last session: nothing more to book, no more calls.
  const allDone = tasks.length > 0 && tasks.every((t) => t.status === 'done');
  // The one main button: Book session when the next session can be booked, else Add package payment.
  const bookable = tasks.some((t) => t.canBook);
  const actions: Record<string, React.ReactNode> = {};
  for (const t of tasks) {
    if (t.canBook) {
      actions[t.key] = <BookSessionButton packageId={pkg.id} sessionNo={t.sessionNo} clientLabel={clientLabel} variant="primary" />;
    } else if (t.session && t.status === 'open') {
      actions[t.key] = (
        <BookSessionButton
          packageId={pkg.id}
          sessionNo={t.sessionNo}
          clientLabel={clientLabel}
          reschedule={{ sessionId: t.session.id, current: presentationLabel(t.session.on_date, t.session.start_time, t.session.end_time) }}
        />
      );
    }
  }

  return (
    <SidePanel title={pkg.client_name ?? 'Not registered yet'} closeHref={closeHref}>
      <div className="mb-5 grid gap-1">
        <a href={`tel:${pkg.phone}`} className="inline-flex min-h-11 w-fit items-center gap-2 font-mono text-[16px] font-semibold text-teal hover:underline">
          <Phone size={16} strokeWidth={2} aria-hidden />
          {pkg.phone}
        </a>
        <p className="m-0 text-[15px] text-ink">
          Package{pkg.package_name ? `: ${pkg.package_name}` : ''}
          {pkg.sessions ? `, ${pkg.sessions} sessions` : ''}
          {pkg.frequency ? ` · ${pkg.frequency}` : ''}
        </p>
        <p className="m-0 text-[14px] text-ink-soft">Started {formatDate(pkg.started_at)}</p>
        {showCrm && (
          <p className="m-0 text-[14px] text-ink-soft">
            CRM: <span className="font-medium text-ink">{pkg.crm_name ?? 'Not assigned yet'}</span>
          </p>
        )}
      </div>

      <dl className="m-0 mb-2 grid grid-cols-3 gap-2 rounded-card border border-sand bg-cream p-3 text-center">
        <div>
          <dt className="text-[12px] text-ink-muted">Package</dt>
          <dd className="m-0 text-[16px] font-semibold text-ink">{formatAmount(pkg.total_paise)}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-ink-muted">Paid so far</dt>
          <dd className="m-0 text-[16px] font-semibold text-teal">{formatAmount(pkg.paid_paise)}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-ink-muted">Remaining</dt>
          <dd className="m-0 text-[16px] font-semibold text-ink">{formatAmount(pkg.remaining_paise)}</dd>
        </div>
      </dl>
      <p className="m-0 mb-4 text-[14px] font-medium text-teal">Next milestone: {milestoneLabel(next)}</p>
      {pkg.remaining_paise > 0 && (
        <div className="mb-6">
          <PackagePaymentDialog purchaseId={pkg.parent_purchase_id} clientLabel={clientLabel} variant={bookable ? 'secondary' : 'primary'} />
        </div>
      )}

      {allDone && (
        <p className="m-0 mb-6 flex items-center gap-2 rounded-card border border-sand bg-mist p-3 text-[15px] font-semibold text-teal">
          <CheckCircle2 size={18} strokeWidth={2} aria-hidden />
          All {tasks.length} sessions completed · {tasks.some((t) => t.feedbackPending) ? 'feedback pending' : 'feedback received'}
        </p>
      )}

      {toCall && (
        <section aria-label="Call to make" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-card border border-sand bg-mist p-3">
          <div className="min-w-0">
            <p className="m-0 text-[13px] font-semibold uppercase tracking-[0.04em] text-teal">
              {CALL_KIND_LABELS[toCall.call.kind]} · Session {toCall.call.session_no}
            </p>
            <p className={cn('m-0 text-[14px]', toCall.late ? 'font-semibold text-coral-deep' : 'text-ink')}>
              {toCall.late ? 'Late · was due ' : toCall.shows ? 'Due ' : `In My tasks from ${dueLabel(toCall.call.created_at, now)} · due `}
              {dueLabel(toCall.call.due_at, now)}
            </p>
          </div>
          <CallDoneButton callId={toCall.call.id} kind={toCall.call.kind} priorCalls={toCall.priorCalls} />
        </section>
      )}

      <JourneyView tasks={tasks} actions={actions} heading="Package journey" numbered={false} />

      {pkg.milestones.length > 0 && (
        <details className="group border-t border-sand pt-3">
          <summary className={SUMMARY}>
            <span className="transition-transform group-open:rotate-90" aria-hidden>
              ›
            </span>
            Milestones ({pkg.milestones.length})
          </summary>
          <ul className="m-0 mt-2 mb-3 grid list-none gap-1.5 p-0">
            {pkg.milestones.map((m) => {
              const met = pkg.paid_paise >= m.paid_paise;
              return (
                <li key={`${m.session}-${m.paid_paise}`} className="flex items-center gap-2.5 text-[14px]">
                  <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full', met ? 'bg-teal text-white' : 'border-2 border-sand bg-white')}>
                    {met && <Check size={13} strokeWidth={3} aria-hidden />}
                  </span>
                  <span className={met ? 'text-ink' : 'text-ink-soft'}>
                    {formatAmount(m.paid_paise)} before session {m.session}
                    <span className="text-ink-muted"> · {met ? 'met' : `${formatAmount(m.paid_paise - pkg.paid_paise)} more`}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      <details className="group border-t border-sand pt-3">
        <summary className={SUMMARY}>
          <span className="transition-transform group-open:rotate-90" aria-hidden>
            ›
          </span>
          Package payments ({payments.length})
        </summary>
        {payments.length === 0 ? (
          <p className="m-0 mt-2 text-[14px] text-ink-muted">No payments to show.</p>
        ) : (
          <ul className="m-0 mt-2 grid list-none gap-3 p-0">
            {payments.map((p) => {
              const manual = p.provider === 'offline';
              return (
                <li key={p.id} className="rounded-card border border-sand p-4">
                  <p className="mb-2 font-semibold text-ink">
                    {formatAmount(p.amount_paise)} · {manual ? 'manual payment' : 'in the app'}
                    {p.refund_needed && <span className="ml-2 text-[13px] font-semibold text-coral-deep">Refund needed · not counted</span>}
                  </p>
                  <dl className="grid gap-1.5">
                    <Row label="Paid">{formatDateTime(p.paid_at)}</Row>
                    <Row label="Method">{paymentMethodLabel(p)}</Row>
                    {manual && (
                      <>
                        <Row label="Reference">
                          <span className="font-mono text-[12px]">{p.reference ?? '—'}</span>
                        </Row>
                        <Row label="Recorded by">{p.recorded_by_name ?? '—'}</Row>
                        <Row label="Accounts check">{p.accounts_check === 'checked' ? 'Checked' : 'Pending'}</Row>
                        {p.proof_url && (
                          <Row label="Proof">
                            <a href={p.proof_url} target="_blank" rel="noreferrer" className="font-medium text-teal hover:underline">
                              Open
                            </a>
                          </Row>
                        )}
                      </>
                    )}
                  </dl>
                </li>
              );
            })}
          </ul>
        )}
      </details>
    </SidePanel>
  );
}
