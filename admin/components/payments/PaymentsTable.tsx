'use client';

import { useCallback, useRef, useState } from 'react';
import { ChevronRight, ExternalLink } from 'lucide-react';
import { cn } from '../brand';
import type { PaymentEntry } from '../../lib/services/payment-entries';
import type { PaymentType } from '../../lib/payment-filters';
import { PaymentSheet } from './PaymentSheet';
import { PackagePaymentSheet } from './PackagePaymentSheet';
import { AssessmentPill, ManualPill, PackagePaymentPill, PaymentPill, assessmentLabel, packagePaymentLabel, paymentLabel } from './PaymentStatusPill';
import { clientName, formatAmount, formatDate, formatTime, methodLabel, paymentMethodLabel, paymentReference } from './format';

// Payments as table rows (stacked cards on narrow screens): assessment payments, package payments, or both in one
// list. A row opens its side sheet; the open payment is kept in the URL (?payment=) so the view can be shared or
// reloaded.

/** What a row shows, whichever kind of payment it is. */
function view(e: PaymentEntry) {
  if (e.kind === 'assessment') {
    const p = e.row;
    return {
      name: clientName(p),
      noName: 'Not logged in yet',
      kind: 'Assessment',
      title: p.test_name,
      sub: p.attempt?.report_id ?? null,
      amount: formatAmount(p.amount_paise, p.currency),
      status: [paymentLabel(p).label, assessmentLabel(p)?.label].filter(Boolean).join(', '),
      pills: (
        <>
          <PaymentPill payment={p} />
          <AssessmentPill payment={p} />
        </>
      ),
    };
  }
  const p = e.row;
  return {
    name: p.client_name,
    noName: 'Not registered yet',
    kind: 'Package',
    title: p.package_name,
    sub: `${p.sessions} sessions`,
    amount: formatAmount(p.amount_paise),
    status: packagePaymentLabel(p).label,
    pills: <PackagePaymentPill payment={p} />,
  };
}

const FOR_HEADING: Record<PaymentType, string> = { all: 'Payment for', assessment: 'Assessment', package: 'Package' };

export function PaymentsTable({ entries, type, initialSelected }: { entries: PaymentEntry[]; type: PaymentType; initialSelected: string | null }) {
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelected && entries.some((e) => e.row.id === initialSelected) ? initialSelected : null
  );
  const opener = useRef<HTMLElement | null>(null);
  const selected = entries.find((e) => e.row.id === selectedId) ?? null;
  // On the All list each row says which kind it is; on the other two the list itself says it.
  const mixed = type === 'all';

  const setUrl = (id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('payment', id);
    else url.searchParams.delete('payment');
    window.history.replaceState(null, '', url);
  };

  const open = (id: string, el: HTMLElement) => {
    opener.current = el;
    setSelectedId(id);
    setUrl(id);
  };

  const close = useCallback(() => {
    setSelectedId(null);
    setUrl(null);
    opener.current?.focus();
  }, []);

  const rowProps = (e: PaymentEntry) => {
    const v = view(e);
    const what = `${e.row.provider === 'offline' ? 'Manual ' : ''}${v.kind.toLowerCase()} payment`;
    return {
      tabIndex: 0,
      role: 'button' as const,
      'aria-label': `${what.charAt(0).toUpperCase()}${what.slice(1)} ${v.amount} from ${v.name ?? e.row.phone}, ${v.status}`,
      onClick: (ev: React.MouseEvent<HTMLElement>) => open(e.row.id, ev.currentTarget),
      onKeyDown: (ev: React.KeyboardEvent<HTMLElement>) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          open(e.row.id, ev.currentTarget);
        }
      },
    };
  };

  const when = (e: PaymentEntry) => e.row.paid_at ?? e.row.created_at;
  const kindCaption = 'text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted';

  return (
    <>
      {/* The list measures its own width (cards when narrow, a table when wide); the sheets stay outside it. */}
      <div className="@container">
      {/* Narrow screens: stacked rows */}
      <ul className="divide-y divide-sand @[52rem]:hidden">
        {entries.map((e) => {
          const v = view(e);
          const p = e.row;
          return (
            <li
              key={p.id}
              {...rowProps(e)}
              className="flex cursor-pointer items-center gap-3 p-4 outline-none transition-colors hover:bg-mist/50 focus-visible:bg-mist"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate font-semibold text-ink">{v.name ?? p.phone}</p>
                  <p className="shrink-0 font-heading font-semibold text-ink">{v.amount}</p>
                </div>
                <p className="mt-0.5 text-[13px] text-ink-muted">
                  {mixed && <span className={kindCaption}>{v.kind} · </span>}
                  {v.title}
                  {v.sub ? ` · ${v.sub}` : ''}
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-muted">
                  <ManualPill provider={p.provider} />
                  <span>
                    {paymentMethodLabel(p)}
                    {p.provider === 'offline' && p.reference ? ` · ${p.reference}` : ''}
                  </span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
                  {v.pills}
                  <span>
                    {formatDate(when(e))}, {formatTime(when(e))}
                  </span>
                </div>
              </div>
              <ChevronRight size={18} strokeWidth={2} className="shrink-0 text-teal" aria-hidden />
            </li>
          );
        })}
      </ul>

      {/* Wide screens: table. The page column is at most about 1,120px wide: the columns are sized to fit it, so the
          table never scrolls sideways; Reference ID and Proof join when there is room (all details are in the sheet). */}
      <div className="hidden overflow-x-auto @[52rem]:block">
        <table className="w-full border-collapse text-left text-[14px]">
          <thead>
            <tr className="border-b border-sand bg-cream text-[12px] uppercase tracking-[0.06em] text-ink-muted">
              <th className="whitespace-nowrap py-3 pl-5 pr-4 font-semibold">Date</th>
              <th className="whitespace-nowrap px-4 py-3 font-semibold">Client</th>
              <th className="whitespace-nowrap px-4 py-3 font-semibold">{FOR_HEADING[type]}</th>
              <th className="whitespace-nowrap px-4 py-3 text-right font-semibold">Amount</th>
              <th className="whitespace-nowrap px-4 py-3 font-semibold">Method</th>
              <th className="hidden whitespace-nowrap px-4 py-3 font-semibold @[68rem]:table-cell">Reference ID</th>
              <th className="hidden whitespace-nowrap px-4 py-3 font-semibold @[68rem]:table-cell">Proof</th>
              <th className="whitespace-nowrap px-4 py-3 font-semibold">Status</th>
              <th className="px-3 py-3">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sand">
            {entries.map((e) => {
              const v = view(e);
              const p = e.row;
              return (
                <tr
                  key={p.id}
                  {...rowProps(e)}
                  data-selected={p.id === selectedId}
                  className="cursor-pointer outline-none transition-colors hover:bg-mist/50 focus-visible:bg-mist data-[selected=true]:bg-mist"
                >
                  <td className="whitespace-nowrap py-3.5 pl-5 pr-4">
                    <p className="text-ink">{formatDate(when(e))}</p>
                    <p className="text-[12px] text-ink-muted">{formatTime(when(e))}</p>
                  </td>
                  <td className="px-4 py-3.5">
                    <p className="font-semibold text-ink">{v.name ?? v.noName}</p>
                    <p className="font-mono text-[12px] text-ink-muted">{p.phone}</p>
                  </td>
                  <td className="min-w-40 px-4 py-3.5">
                    {mixed && <p className={kindCaption}>{v.kind}</p>}
                    <p className="text-ink">{v.title}</p>
                    <p className={cn('whitespace-nowrap text-[12px] text-ink-muted', e.kind === 'assessment' && 'font-mono')}>{v.sub ?? '—'}</p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-right font-heading font-semibold text-ink">{v.amount}</td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-ink-soft">
                    {/* Two short lines, so the column stays narrow: how it came in, then the method. */}
                    <div className="flex flex-col items-start gap-1">
                      {p.provider === 'offline' ? (
                        <>
                          <ManualPill provider={p.provider} />
                          <span>{paymentMethodLabel(p)}</span>
                        </>
                      ) : (
                        <>
                          <span>Razorpay</span>
                          {p.method && <span className="text-[12px] text-ink-muted">{methodLabel(p.method)}</span>}
                        </>
                      )}
                    </div>
                  </td>
                  <td className="hidden max-w-40 truncate px-4 py-3.5 font-mono text-[12px] text-ink-muted @[68rem]:table-cell">
                    {paymentReference(p) || '—'}
                  </td>
                  <td className="hidden px-4 py-3.5 @[68rem]:table-cell">
                    {p.proof_url ? (
                      <a
                        href={p.proof_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(ev) => ev.stopPropagation()}
                        onKeyDown={(ev) => ev.stopPropagation()}
                        className="inline-flex min-h-11 items-center gap-1 font-semibold text-teal hover:underline"
                      >
                        Open
                        <ExternalLink size={14} strokeWidth={2} aria-hidden />
                      </a>
                    ) : (
                      <span className="text-ink-muted">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex flex-col items-start gap-1.5">{v.pills}</div>
                  </td>
                  <td className="px-3 py-3.5 text-right">
                    <ChevronRight size={18} strokeWidth={2} className="inline text-teal" aria-hidden />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </div>

      <PaymentSheet payment={selected?.kind === 'assessment' ? selected.row : null} onClose={close} />
      <PackagePaymentSheet payment={selected?.kind === 'package' ? selected.row : null} onClose={close} />
    </>
  );
}
