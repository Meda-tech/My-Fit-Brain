'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { clearPackagePlanAction, packageBalanceAction, savePackagePlanAction } from '../../app/purchases/package-actions';
import { Button, Notice, cn, helpTextClasses, inputClasses, labelClasses } from '../brand';
import { formatDate } from '../payments/format';
import { rupees, type Milestone, type PackageBalance } from '../../lib/package';
import {
  PLAN_REASON_MAX,
  instalmentStates,
  instalmentsOf,
  parsePlan,
  parsePlanReason,
  type PackagePlan,
  type PlanInstalment,
} from '../../lib/package-plan';
import { Portal } from '../Portal';

// The payment plan of one client package, in the purchase side panel and the CRM side panel: the instalments, each
// "₹X before Session N", with what is already paid. Standard = the plan from Settings; Custom = made for this client
// by a super admin (owner, 2026-12-05). The client's coordinator and CRM only read it. Super admins get "Make custom
// plan" / "Change plan": a dialog with one row per instalment, the total left to allocate, and a required reason.
// Only the instalments change: the price and the sessions never do. The database checks every rule again.

type Row = { session: string; amount: string };

const toRows = (instalments: PlanInstalment[]): Row[] => instalments.map((i) => ({ session: String(i.session), amount: String(i.amount_paise / 100) }));

export function PaymentPlan({
  purchaseId,
  clientLabel,
  totalPaise,
  paidPaise,
  plan,
  milestones,
  canEdit,
  className,
}: {
  /** The assessment purchase the package is for. */
  purchaseId: string;
  clientLabel: string;
  /** The whole package amount (price − advance). */
  totalPaise: number;
  /** Paid so far, or null when this staff member does not see every payment (a coordinator after the handover). */
  paidPaise: number | null;
  /** The custom plan in use, or null: the standard plan. */
  plan: PackagePlan | null;
  /** Paid in total before a session, by the plan in force. */
  milestones: Milestone[];
  /** Super admins, while something remains to be paid. */
  canEdit: boolean;
  className?: string;
}) {
  const instalments = plan ? plan.instalments : instalmentsOf(milestones, totalPaise);
  const states = instalmentStates(instalments, paidPaise ?? 0);
  return (
    <details className={cn('group', className)} open={!!plan}>
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-2 font-semibold text-teal">
        <span className="transition-transform group-open:rotate-90" aria-hidden>
          ›
        </span>
        Payment plan
        <span className={cn('rounded-full px-3 py-0.5 text-[12px] font-semibold leading-5', plan ? 'bg-teal text-white' : 'bg-mist text-teal')}>
          {plan ? 'Custom' : 'Standard'}
        </span>
        <span className="text-[13px] font-normal text-ink-muted">
          {instalments.length} {instalments.length === 1 ? 'instalment' : 'instalments'}
        </span>
      </summary>
      <ul className="m-0 mt-1 grid list-none gap-1.5 p-0">
        {states.map((i) => (
          <li key={i.session} className="flex items-center gap-2.5 text-[14px]">
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
                paidPaise !== null && i.state === 'paid' ? 'bg-teal text-white' : 'border-2 border-sand bg-white'
              )}
            >
              {paidPaise !== null && i.state === 'paid' && <Check size={13} strokeWidth={3} aria-hidden />}
            </span>
            <span className={paidPaise !== null && i.state === 'paid' ? 'text-ink' : 'text-ink-soft'}>
              <span className="font-medium text-ink">{rupees(i.amount_paise)}</span> before Session {i.session}
              {paidPaise !== null && (
                <span className="text-ink-muted"> · {i.state === 'paid' ? 'paid' : `${rupees(i.amount_paise - i.paid_paise)} to pay`}</span>
              )}
            </span>
          </li>
        ))}
        {instalments.length === 0 && <li className="text-[14px] text-ink-muted">No instalments are set.</li>}
      </ul>
      {plan && (
        <p className="m-0 mt-2 text-[13px] text-ink-muted">
          Made for this client by {plan.created_by_name ?? 'a super admin'}, {formatDate(plan.created_at)}. Reason: {plan.reason}
        </p>
      )}
      {!plan && <p className="m-0 mt-2 text-[13px] text-ink-muted">The usual plan from Settings.</p>}
      {canEdit && (
        <div className="mt-3 mb-1">
          <PlanDialog purchaseId={purchaseId} clientLabel={clientLabel} plan={plan} current={instalments} />
        </div>
      )}
    </details>
  );
}

function PlanDialog({ purchaseId, clientLabel, plan, current }: { purchaseId: string; clientLabel: string; plan: PackagePlan | null; current: PlanInstalment[] }) {
  const [open, setOpen] = useState(false);
  const [balance, setBalance] = useState<PackageBalance | null | 'loading'>('loading');
  const [rows, setRows] = useState<Row[]>([]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const id = `payment-plan-${purchaseId}`;
  // The message sits at the end of a list that scrolls: bring it into view when it appears.
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !pending) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, pending]);

  const start = () => {
    setBalance('loading');
    setRows(current.length > 0 ? toRows(current) : [{ session: '1', amount: '' }]);
    setReason('');
    setError(null);
    setOpen(true);
    packageBalanceAction(purchaseId)
      .then(setBalance)
      .catch(() => setBalance(null));
  };

  const b = balance && balance !== 'loading' ? balance : null;
  const digits = (v: string) => v.replace(/[^\d,]/g, '');
  const setRow = (i: number, key: keyof Row, value: string) => setRows((r) => r.map((row, j) => (j === i ? { ...row, [key]: key === 'amount' ? digits(value) : value } : row)));
  const amountOf = (r: Row) => Number(r.amount.replace(/,/g, '') || 0) * 100;
  const allocated = rows.reduce((sum, r) => sum + amountOf(r), 0);
  const left = b ? b.total_paise - allocated : 0;
  const lastSession = Number(rows.at(-1)?.session ?? 0);
  const canAdd = !!b && rows.length < b.sessions && lastSession < b.sessions;
  // How much of each typed instalment is already paid (payments fill the instalments in order).
  const states = b ? instalmentStates(rows.map((r) => ({ session: Number(r.session), amount_paise: amountOf(r) })), b.paid_paise) : [];

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!b) return;
    const parsed = parsePlan(rows, { totalPaise: b.total_paise, sessions: b.sessions });
    if (!parsed.ok) return setError(parsed.error);
    const why = parsePlanReason(reason);
    if (!why.ok) return setError(why.error);
    setError(null);
    startTransition(async () => {
      const result = await savePackagePlanAction(purchaseId, rows, reason);
      if (!result.ok) return setError(result.error);
      setOpen(false);
    });
  };

  const backToStandard = () => {
    const why = parsePlanReason(reason);
    if (!why.ok) return setError('Write the reason for going back to the standard plan (3 to 300 characters).');
    setError(null);
    startTransition(async () => {
      const result = await clearPackagePlanAction(purchaseId, reason);
      if (!result.ok) return setError(result.error);
      setOpen(false);
    });
  };

  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={start} className="whitespace-nowrap">
        {plan ? 'Change plan' : 'Make custom plan'}
      </Button>

      {open && (
        <Portal>
          <div className="fixed inset-0 z-60 flex items-end justify-center sm:items-center sm:p-4">
            <div className="absolute inset-0 bg-night/40" onClick={() => !pending && setOpen(false)} />
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={id}
              className="relative flex max-h-dvh w-full flex-col rounded-t-card bg-white shadow-card sm:max-h-[calc(100dvh-2rem)] sm:max-w-xl sm:rounded-card"
            >
              <div className="flex items-start justify-between gap-3 border-b border-sand px-5 pt-5 pb-4 sm:px-6">
                <div className="min-w-0">
                  <h2 id={id} className="font-heading text-[22px] font-semibold text-teal">
                    Custom payment plan
                  </h2>
                  <p className="mt-1 text-[14px] text-ink-muted">
                    {clientLabel}
                    {b && (
                      <>
                        {' '}
                        · Package {rupees(b.total_paise)} · Paid so far {rupees(b.paid_paise)} · {b.sessions} sessions
                      </>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !pending && setOpen(false)}
                  aria-label="Close"
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-mist hover:text-teal"
                >
                  <X size={20} strokeWidth={2} aria-hidden />
                </button>
              </div>

              {balance === 'loading' ? (
                <p className="m-0 px-5 py-8 text-ink-muted sm:px-6">Loading…</p>
              ) : !b ? (
                <div className="px-5 py-6 sm:px-6">
                  <Notice variant="info" role="status">
                    A payment plan can be made after the report presentation is marked done.
                  </Notice>
                </div>
              ) : b.remaining_paise <= 0 ? (
                <div className="px-5 py-6 sm:px-6">
                  <Notice variant="info" role="status">
                    This package is paid in full ({rupees(b.total_paise)}). There is nothing left to plan.
                  </Notice>
                </div>
              ) : (
                <form onSubmit={save} className="flex min-h-0 flex-1 flex-col" noValidate>
                  <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto px-5 py-5 sm:px-6">
                    <p className="m-0 text-[14px] text-ink-soft">
                      Say how much the client pays before which session. A session can be booked only when everything up to it is paid. The package
                      price and the {b.sessions} sessions stay the same.
                    </p>

                    <fieldset className="m-0 grid gap-3 border-0 p-0">
                      <legend className={labelClasses}>Instalments</legend>
                      {rows.map((row, i) => {
                        const state = states[i];
                        return (
                          <div key={i} className="rounded-card border border-sand p-3">
                            <div className="flex flex-wrap items-end gap-2">
                              <div className="min-w-28 flex-1">
                                <label htmlFor={`${id}-amount-${i}`} className="mb-1 block text-[13px] text-ink-muted">
                                  Amount (₹)
                                </label>
                                <input
                                  id={`${id}-amount-${i}`}
                                  inputMode="numeric"
                                  maxLength={9}
                                  value={row.amount}
                                  onChange={(e) => setRow(i, 'amount', e.target.value)}
                                  className={inputClasses}
                                />
                              </div>
                              <div className="min-w-36 flex-1">
                                <label htmlFor={`${id}-session-${i}`} className="mb-1 block text-[13px] text-ink-muted">
                                  Pay before
                                </label>
                                <select
                                  id={`${id}-session-${i}`}
                                  value={row.session}
                                  disabled={i === 0}
                                  onChange={(e) => setRow(i, 'session', e.target.value)}
                                  className={inputClasses}
                                >
                                  {Array.from({ length: b.sessions }, (_, n) => n + 1)
                                    .filter((n) => (i === 0 ? n === 1 : n > Number(rows[i - 1].session) || n === Number(row.session)))
                                    .map((n) => (
                                      <option key={n} value={n}>
                                        Session {n}
                                      </option>
                                    ))}
                                </select>
                              </div>
                              {i > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setRows((r) => r.filter((_, j) => j !== i))}
                                  aria-label={`Remove instalment ${i + 1}`}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft hover:bg-mist hover:text-teal"
                                >
                                  <X size={18} strokeWidth={2} aria-hidden />
                                </button>
                              )}
                            </div>
                            <p className="m-0 mt-1.5 text-[13px] text-ink-muted">
                              {i === 0 ? 'The first instalment starts the sessions (the package goes to the CRM team). ' : ''}
                              {state && state.amount_paise > 0 && b.paid_paise > 0
                                ? state.state === 'paid'
                                  ? 'Already paid.'
                                  : state.state === 'part'
                                    ? `${rupees(state.paid_paise)} of it is already paid.`
                                    : ''
                                : ''}
                            </p>
                          </div>
                        );
                      })}
                      {canAdd && (
                        <div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setRows((r) => [...r, { session: String(Math.min(lastSession + 1, b.sessions)), amount: left > 0 ? String(left / 100) : '' }])}
                          >
                            <Plus size={16} strokeWidth={2} aria-hidden /> Add instalment
                          </Button>
                        </div>
                      )}
                    </fieldset>

                    <p
                      role="status"
                      className={cn('m-0 rounded-card border border-sand p-3 text-[14px]', left === 0 ? 'bg-mist font-medium text-teal' : 'bg-cream font-medium text-coral-deep')}
                    >
                      {left === 0
                        ? `The instalments add up to the package amount (${rupees(b.total_paise)}).`
                        : left > 0
                          ? `${rupees(left)} still to add: the instalments must add up to ${rupees(b.total_paise)}.`
                          : `${rupees(-left)} too much: the instalments must add up to ${rupees(b.total_paise)}.`}
                    </p>

                    <div>
                      <label htmlFor={`${id}-reason`} className={labelClasses}>
                        Reason
                      </label>
                      <textarea
                        id={`${id}-reason`}
                        rows={2}
                        maxLength={PLAN_REASON_MAX}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className={inputClasses}
                      />
                      <p className={helpTextClasses}>Why this client has their own plan. The coordinator and the CRM see it.</p>
                    </div>

                    <div ref={errorRef}>
                      {error && (
                        <Notice variant="error" role="alert">
                          {error}
                        </Notice>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col-reverse gap-3 border-t border-sand px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                    <div>
                      {plan && (
                        <Button type="button" variant="ghost" size="sm" onClick={backToStandard} disabled={pending}>
                          Back to the standard plan
                        </Button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                        Cancel
                      </Button>
                      <Button type="submit" loading={pending} loadingText="Saving…">
                        Save plan
                      </Button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
