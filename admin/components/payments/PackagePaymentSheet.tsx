'use client';

import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { PackagePaymentRow } from '../../lib/services/packages';
import { ManualPill, PackagePaymentPill } from './PaymentStatusPill';
import { formatAmount, formatDateTime, paymentMethodLabel } from './format';
import { CopyText, Row, Section, SheetHeader, SideSheet } from './sheet-parts';

// Side sheet with everything about one package payment: read only (package payments are added from the purchase,
// by the client's coordinator or CRM). The same frame and order as the assessment payment's sheet.

export function PackagePaymentSheet({ payment, onClose }: { payment: PackagePaymentRow | null; onClose: () => void }) {
  return (
    <SideSheet open={!!payment} onClose={onClose} labelledBy="package-payment-sheet-title">
      {payment && <SheetBody payment={payment} onClose={onClose} />}
    </SideSheet>
  );
}

function SheetBody({ payment: p, onClose }: { payment: PackagePaymentRow; onClose: () => void }) {
  const manual = p.provider === 'offline';
  return (
    <>
      <SheetHeader caption="Package payment" title={formatAmount(p.amount_paise)} titleId="package-payment-sheet-title" onClose={onClose}>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
          <ManualPill provider={p.provider} />
          <PackagePaymentPill payment={p} />
          <span>{formatDateTime(p.paid_at ?? p.created_at)}</span>
        </div>
      </SheetHeader>

      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
        {p.status === 'failed' && p.failure_reason && (
          <p className="rounded-input border border-sand bg-cream p-3 text-[14px] text-ink-soft">
            <span className="font-semibold text-coral-deep">Did not go through.</span> {p.failure_reason}
          </p>
        )}
        {p.refund_status === 'needed' && (
          <p className="rounded-input border border-sand bg-cream p-3 text-[14px] text-ink-soft">
            <span className="font-semibold text-coral-deep">Refund needed.</span> This payment is more than was left to pay for the package, so
            it is not counted.
          </p>
        )}

        <Section title="Client">
          <Row label="Name">
            {p.client_id && p.client_name ? (
              <Link href={`/clients/${p.client_id}`} className="font-semibold text-teal hover:underline">
                {p.client_name}
              </Link>
            ) : (
              (p.client_name ?? 'Not registered yet')
            )}
          </Row>
          <Row label="Mobile">
            <span className="font-mono text-[13px]">{p.phone}</span>
          </Row>
          <Row label="Coordinator">{p.coordinator_name ?? 'None yet'}</Row>
        </Section>

        <Section title="Package">
          <Row label="Package">{p.package_name}</Row>
          <Row label="Sessions">{p.sessions}</Row>
          <Row label="Purchase">
            <Link
              href={`/purchases?tab=paid&open=${p.purchase_id}`}
              className="inline-flex min-h-11 items-center font-semibold text-teal hover:underline"
            >
              Open purchase
            </Link>
          </Row>
        </Section>

        <Section title="Payment details">
          <Row label="Amount">{formatAmount(p.amount_paise)}</Row>
          <Row label="Method">{paymentMethodLabel(p)}</Row>
          {manual ? (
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
              <Row label="Accounts check">{p.accounts_check === 'checked' ? 'Checked' : 'Pending'}</Row>
              {p.note && <Row label="Note">{p.note}</Row>}
            </>
          ) : (
            <>
              <Row label="Started at">{formatDateTime(p.created_at)}</Row>
              <Row label="Paid at">{formatDateTime(p.paid_at)}</Row>
            </>
          )}
          <Row label="Our reference">
            <CopyText value={p.id} />
          </Row>
        </Section>

        {!manual && (
          <Section title="Razorpay">
            <Row label="Payment ID">{p.provider_payment_id ? <CopyText value={p.provider_payment_id} /> : '—'}</Row>
            <Row label="Order ID">
              <CopyText value={p.provider_order_id} />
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
