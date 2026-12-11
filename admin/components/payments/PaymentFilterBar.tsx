'use client';

import { useCallback, useRef, useState } from 'react';
import Link from 'next/link';
import { Search, SlidersHorizontal, X } from 'lucide-react';
import { Button, cn, inputClasses, labelClasses } from '../brand';
import { useGo } from '../nav-signal';
import {
  NO_FILTERS,
  PAYMENT_METHOD_FILTERS,
  PAYMENT_PERIODS,
  activeFilters,
  paymentsHref,
  type PaymentFilters,
  type PaymentList,
  type PaymentMethodFilter,
  type PaymentPeriod,
  type PaymentType,
} from '../../lib/payment-filters';
import { SheetHeader, SideSheet } from './sheet-parts';

// The one light row above the payments list: a search box and a Filters button. The button opens a side sheet with
// everything a list can be filtered by (status, method, date); what is in use shows as small chips under the row,
// each with its own remove. The address carries the choice, so a filtered list can be shared or reloaded.

interface Props {
  type: PaymentType;
  filters: PaymentFilters;
  /** The statuses of this list, with how many payments each has (all time). */
  statuses: { id: PaymentList | 'all'; label: string; count: number | null }[];
}

type DateChoice = PaymentPeriod | 'custom';

interface Draft {
  status: PaymentList | 'all';
  method: PaymentMethodFilter | 'all';
  date: DateChoice;
  from: string;
  to: string;
}

const draftOf = (f: PaymentFilters): Draft => ({ status: f.status, method: f.method, date: f.from || f.to ? 'custom' : f.period, from: f.from, to: f.to });

const CHIP =
  'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-sand bg-white px-4 text-[14px] font-medium text-ink-soft transition-colors hover:border-teal hover:text-teal has-checked:border-teal has-checked:bg-mist has-checked:font-semibold has-checked:text-teal has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-coral';

function Choice<T extends string>({
  name,
  legend,
  hint,
  options,
  value,
  onChange,
}: {
  name: string;
  legend: string;
  hint?: string;
  options: { id: T; label: string; count?: number | null }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-[14px] font-semibold text-ink">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.id} className={CHIP}>
            <input type="radio" name={name} value={o.id} checked={o.id === value} onChange={() => onChange(o.id)} className="sr-only" />
            {o.label}
            {o.count != null && <span className="text-[13px] font-normal text-ink-muted">{o.count}</span>}
          </label>
        ))}
      </div>
      {hint && <p className="mt-2 text-[13px] text-ink-muted">{hint}</p>}
    </fieldset>
  );
}

export function PaymentFilterBar({ type, filters, statuses }: Props) {
  const go = useGo();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => draftOf(filters));
  const [error, setError] = useState<string | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const active = activeFilters(filters);

  const show = () => {
    // The sheet always starts from what the list shows now.
    setDraft(draftOf(filters));
    setError(null);
    setOpen(true);
  };
  const close = useCallback(() => {
    setOpen(false);
    opener.current?.focus();
  }, []);

  const apply = (e: React.FormEvent) => {
    e.preventDefault();
    const custom = draft.date === 'custom';
    if (custom && draft.from && draft.to && draft.from > draft.to) {
      setError('The first date must be on or before the last date.');
      return;
    }
    setOpen(false);
    go(
      paymentsHref(type, {
        status: draft.status,
        method: draft.method,
        period: custom ? 'all' : (draft.date as PaymentPeriod),
        from: custom ? draft.from : '',
        to: custom ? draft.to : '',
        q: filters.q,
      })
    );
  };

  const search = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = String(new FormData(e.currentTarget).get('q') ?? '').trim().slice(0, 80);
    go(paymentsHref(type, { ...filters, q, page: 1 }));
  };

  const chip = 'inline-flex min-h-9 items-center gap-1.5 rounded-full bg-mist pl-3.5 pr-2 text-[13px] font-semibold text-teal hover:bg-sand';

  return (
    <div className="space-y-3 border-b border-sand p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {/* key: the box follows the address (Clear, a removed chip, another list). */}
        <form key={filters.q} onSubmit={search} role="search" className="flex flex-1 items-center gap-2">
          <div className="relative flex-1">
            <Search size={18} strokeWidth={2} aria-hidden className="pointer-events-none absolute left-3.5 top-3.75 text-teal" />
            <input
              type="search"
              name="q"
              aria-label="Search payments"
              defaultValue={filters.q}
              placeholder="Search name, mobile, Razorpay ID or reference"
              className={`${inputClasses} pl-10`}
            />
          </div>
          <Button type="submit" variant="ghost" size="sm">
            Search
          </Button>
        </form>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-haspopup="dialog"
          onClick={(e) => {
            opener.current = e.currentTarget;
            show();
          }}
        >
          <SlidersHorizontal size={16} strokeWidth={2} aria-hidden />
          Filters
          {active.length > 0 && (
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-teal px-1.5 text-[12px] font-semibold leading-none text-white">
              {active.length}
              <span className="sr-only"> in use</span>
            </span>
          )}
        </Button>
      </div>

      {(active.length > 0 || filters.q) && (
        <div className="flex flex-wrap items-center gap-2">
          {filters.q && (
            <Link href={paymentsHref(type, { ...filters, q: '', page: 1 })} aria-label={`Remove search ${filters.q}`} className={chip}>
              <span className="max-w-48 truncate">Search: {filters.q}</span>
              <X size={14} strokeWidth={2} aria-hidden />
            </Link>
          )}
          {active.map((a) => (
            <Link key={a.key} href={paymentsHref(type, a.without)} aria-label={`Remove filter ${a.label}`} className={chip}>
              {a.label}
              <X size={14} strokeWidth={2} aria-hidden />
            </Link>
          ))}
          {active.length + (filters.q ? 1 : 0) > 1 && (
            <Link href={paymentsHref(type)} className="inline-flex min-h-9 items-center px-2 text-[13px] font-semibold text-teal hover:underline">
              Clear all
            </Link>
          )}
        </div>
      )}

      <SideSheet open={open} onClose={close} labelledBy="payment-filters-title">
        <SheetHeader title="Filters" titleId="payment-filters-title" onClose={close} />
        <form onSubmit={apply} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
            <Choice name="status" legend="Status" options={statuses} value={draft.status} onChange={(status) => setDraft((d) => ({ ...d, status }))} />
            <Choice
              name="method"
              legend="Method"
              hint="Manual = every payment recorded by the team: UPI, bank transfer and other."
              options={PAYMENT_METHOD_FILTERS}
              value={draft.method}
              onChange={(method) => setDraft((d) => ({ ...d, method }))}
            />
            <div>
              <Choice<DateChoice>
                name="date"
                legend="Date"
                options={[...PAYMENT_PERIODS, { id: 'custom', label: 'Pick dates' }]}
                value={draft.date}
                onChange={(date) => {
                  setError(null);
                  setDraft((d) => ({ ...d, date }));
                }}
              />
              {draft.date === 'custom' && (
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className={labelClasses}>
                    From
                    <input
                      type="date"
                      value={draft.from}
                      onChange={(e) => setDraft((d) => ({ ...d, from: e.target.value }))}
                      className={cn(inputClasses, 'mt-1.5 min-h-11')}
                    />
                  </label>
                  <label className={labelClasses}>
                    To
                    <input
                      type="date"
                      value={draft.to}
                      onChange={(e) => setDraft((d) => ({ ...d, to: e.target.value }))}
                      className={cn(inputClasses, 'mt-1.5 min-h-11')}
                    />
                  </label>
                </div>
              )}
              <p className="mt-2 text-[13px] text-ink-muted">By the date paid. A payment that was not made counts on the day it was tried.</p>
              {error && (
                <p role="alert" className="mt-2 text-[14px] text-coral-deep">
                  {error}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 border-t border-sand px-5 py-4 sm:px-6">
            <Button type="submit">Show payments</Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setError(null);
                setDraft(draftOf(NO_FILTERS));
              }}
            >
              Clear all
            </Button>
          </div>
        </form>
      </SideSheet>
    </div>
  );
}
