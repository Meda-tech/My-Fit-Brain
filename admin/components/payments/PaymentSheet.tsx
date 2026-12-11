'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { cancelPaymentAction, markRefundedAction, movePurchaseAction } from '../../app/payments/actions';
import { CANCEL_REASON_MAX_LENGTH } from '../../lib/offline-payments';
import { Button, inputClasses, labelClasses } from '../brand';
import type { PaymentListRow } from '../../lib/services/payments';
import { AssessmentPill, ManualPill, PaymentPill } from './PaymentStatusPill';
import { ATTEMPT_STATUS_LABELS, formatAmount, formatDateTime, paymentMethodLabel } from './format';
import { CopyText, Row, Section, SheetHeader, SideSheet } from './sheet-parts';

// Side sheet with everything about one assessment payment (the frame is shared: ./sheet-parts).

export function PaymentSheet({ payment, onClose }: { payment: PaymentListRow | null; onClose: () => void }) {
  return (
    <SideSheet open={!!payment} onClose={onClose} labelledBy="payment-sheet-title">
      {payment && <SheetBody payment={payment} onClose={onClose} />}
    </SideSheet>
  );
}

function SheetBody({ payment: p, onClose }: { payment: PaymentListRow; onClose: () => void }) {
  const client = p.client ?? p.registered;
  const location = [client?.city, client?.state].filter(Boolean).join(', ');
  return (
    <>
      <SheetHeader caption="Assessment payment" title={formatAmount(p.amount_paise, p.currency)} titleId="payment-sheet-title" onClose={onClose}>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
          <ManualPill provider={p.provider} />
          <PaymentPill payment={p} />
          <AssessmentPill payment={p} />
          <span>{p.status === 'paid' ? formatDateTime(p.paid_at) : formatDateTime(p.created_at)}</span>
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
        {p.status === 'failed' && (p.failure_reason || p.failure_code) && (
          <p className="rounded-input border border-sand bg-cream p-3 text-[14px] text-ink-soft">
            <span className="font-semibold text-coral-deep">Did not go through.</span> {p.failure_reason}
            {p.failure_code ? ` (${p.failure_code})` : ''}
          </p>
        )}
        {p.status === 'cancelled' && (
          <p className="rounded-input border border-sand bg-cream p-3 text-[14px] text-ink-soft">
            <span className="font-semibold text-ink">Cancelled</span> {formatDateTime(p.cancelled_at)}
            {p.cancelled_by_name ? ` by ${p.cancelled_by_name}` : ''}. Reason: {p.cancel_reason}
          </p>
        )}

        <Section title="Purchase">
          <Row label="Paid for number">
            <span className="font-mono text-[13px]">{p.phone}</span>
          </Row>
          <Row label="Logged in">{p.claimed_at ? formatDateTime(p.claimed_at) : 'Not yet (logs in with this number)'}</Row>
        </Section>

        <PurchaseActions payment={p} />

        <Section title="Client">
          {client ? (
            <>
              {!p.client && (
                <p className="py-2.5 text-[14px] text-ink-muted">
                  Registered with this number. Only paid purchases are linked to the account, so this one is not.
                </p>
              )}
              <Row label="Name">
                <Link href={`/clients/${client.id}`} className="font-semibold text-teal hover:underline">
                  {client.full_name}
                </Link>
              </Row>
              <Row label="Mobile">
                <span className="font-mono text-[13px]">{client.phone}</span>
              </Row>
              <Row label="Email">{client.email || '—'}</Row>
              <Row label="Gender · age">
                {client.gender} · {client.age} years
              </Row>
              <Row label="Location">{location || '—'}</Row>
            </>
          ) : p.age_stop ? (
            <>
              <p className="mb-2 text-[14px] text-coral-deep">Stopped at registration: under 18. No account was created.</p>
              <Row label="Name (typed)">{p.age_stop.full_name || '—'}</Row>
              <Row label="Age entered">{p.age_stop.age} years</Row>
              <Row label="Stopped at">{formatDateTime(p.age_stop.last_at)}</Row>
            </>
          ) : (
            <p className="text-[14px] text-ink-muted">Nobody has logged in with this number yet.</p>
          )}
        </Section>

        <Section title="Assessment">
          <Row label="Test">{p.test_name}</Row>
          {p.attempt ? (
            <>
              <Row label="Report ID">
                <Link href={`/attempts/${p.attempt.id}`} className="font-mono text-[13px] font-semibold text-teal hover:underline">
                  {p.attempt.report_id ?? '—'}
                </Link>
              </Row>
              <Row label="Status">{ATTEMPT_STATUS_LABELS[p.attempt.status] ?? p.attempt.status}</Row>
              <Row label="Version">{p.attempt.version_number ?? '—'}</Row>
              <Row label="Started">{formatDateTime(p.attempt.started_at)}</Row>
              <Row label="Completed">{formatDateTime(p.attempt.completed_at)}</Row>
            </>
          ) : (
            <p className="text-[14px] text-ink-muted">
              {p.status !== 'paid'
                ? p.paid_later
                  ? 'No assessment here: the payment was not made. This number paid for the same test later.'
                  : 'No assessment: the payment was not made.'
                : p.refund_status
                  ? 'No assessment: the purchase is marked for refund.'
                  : 'Not started yet. The assessment and its report ID are created when the client presses Start.'}
            </p>
          )}
        </Section>

        <Section title="Payment details">
          <Row label="Amount">{formatAmount(p.amount_paise, p.currency)}</Row>
          <Row label="Method">{paymentMethodLabel(p)}</Row>
          {p.provider === 'offline' ? (
            <>
              <Row label="Reference ID">{p.reference ? <CopyText value={p.reference} /> : '—'}</Row>
              <Row label="Date paid">{formatDateTime(p.paid_at)}</Row>
              <Row label="Proof">
                {p.proof_url ? (
                  <a
                    href={p.proof_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-teal hover:underline"
                  >
                    Open in Drive
                    <ExternalLink size={15} strokeWidth={2} aria-hidden />
                  </a>
                ) : (
                  '—'
                )}
              </Row>
              <Row label="Recorded by">{p.recorded_by_name ?? '—'}</Row>
              <Row label="Recorded at">{formatDateTime(p.created_at)}</Row>
              {p.note && <Row label="Note">{p.note}</Row>}
              <Row label="Our reference">
                <CopyText value={p.id} />
              </Row>
            </>
          ) : (
            <>
              <Row label="Started at">{formatDateTime(p.created_at)}</Row>
              <Row label="Paid at">{formatDateTime(p.paid_at)}</Row>
            </>
          )}
          <Row label="Last update">{formatDateTime(p.updated_at)}</Row>
        </Section>

        {p.provider === 'razorpay' && (
        <Section title="Razorpay">
          <Row label="Payment ID">
            {p.provider_payment_id ? <CopyText value={p.provider_payment_id} /> : '—'}
          </Row>
          <Row label="Order ID">
            <CopyText value={p.provider_order_id} />
          </Row>
          <Row label="Our reference">
            <CopyText value={p.id} />
          </Row>
          {p.provider_payment_id && (
            <a
              href={`https://dashboard.razorpay.com/app/payments/${encodeURIComponent(p.provider_payment_id)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-[14px] font-semibold text-teal hover:underline"
            >
              Open in Razorpay
              <ExternalLink size={15} strokeWidth={2} aria-hidden />
            </a>
          )}
        </Section>
        )}
      </div>
    </>
  );
}

/**
 * Only for a paid purchase that is not started: move to another number; then mark refunded (Razorpay)
 * or cancel with a reason (offline; the row stays, nothing is deleted).
 */
function PurchaseActions({ payment: p }: { payment: PaymentListRow }) {
  const [pending, startTransition] = useTransition();
  const [mode, setMode] = useState<'idle' | 'move' | 'cancel'>('idle');
  const [phone, setPhone] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (p.status !== 'paid' || p.attempt || p.refund_status === 'refunded') return null;
  const moving = mode === 'move';
  const setMoving = (on: boolean) => setMode(on ? 'move' : 'idle');

  const run = (action: () => Promise<{ error: string | null }>) => {
    setError(null);
    startTransition(async () => {
      const { error } = await action();
      if (error) {
        setError(error);
        return;
      }
      setMode('idle');
      setPhone('');
      setReason('');
    });
  };

  if (mode === 'cancel') {
    return (
      <section className="space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => cancelPaymentAction(p.id, reason));
          }}
          className="space-y-2 rounded-card border border-sand p-4"
        >
          <label htmlFor="cancel-reason" className={labelClasses}>
            Why is this payment cancelled?
          </label>
          <textarea
            id="cancel-reason"
            required
            minLength={3}
            maxLength={CANCEL_REASON_MAX_LENGTH}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={`${inputClasses} py-2.5`}
          />
          <p className="text-[13px] text-ink-muted">
            The payment stays in the list as cancelled, with the reason, your name and the time. The client can no longer start it.
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={pending} loadingText="Cancelling…">
              Cancel payment
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setMode('idle')} disabled={pending}>
              Keep payment
            </Button>
          </div>
        </form>
        {error && (
          <p role="alert" className="text-[14px] text-coral-deep">
            {error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-3">
      {p.refund_status === 'needed' && (
        <p className="rounded-input border border-sand bg-cream p-3 text-[14px] text-ink-soft">
          <span className="font-semibold text-coral-deep">Refund needed.</span> Refund it in the Razorpay dashboard, then mark it
          refunded here.
        </p>
      )}
      {moving ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(() => movePurchaseAction(p.id, phone));
          }}
          className="space-y-2 rounded-card border border-sand p-4"
        >
          <label htmlFor="move-phone" className={labelClasses}>
            New mobile number
          </label>
          <input
            id="move-phone"
            type="tel"
            inputMode="numeric"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="98765 43210"
            className={inputClasses}
          />
          <p className="text-[13px] text-ink-muted">
            Whoever logs in with the new number gets this purchase on Home. The current link to a client is removed.
          </p>
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={pending} loadingText="Moving…">
              Move purchase
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setMoving(false)} disabled={pending}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => setMoving(true)} disabled={pending}>
            Move purchase to another number
          </Button>
          {p.provider === 'offline' ? (
            p.refund_status === null && (
              <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setMode('cancel')}>
                Cancel payment
              </Button>
            )
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={pending}
              onClick={() => {
                if (window.confirm('Mark this purchase as refunded? Do this only after the money was returned in Razorpay. It cannot be undone.')) {
                  run(() => markRefundedAction(p.id));
                }
              }}
            >
              Mark refunded
            </Button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-[14px] text-coral-deep">
          {error}
        </p>
      )}
    </section>
  );
}

