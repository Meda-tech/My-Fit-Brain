import { describe, expect, it } from 'vitest';
import {
  NO_FILTERS,
  PAYMENT_LISTS,
  PAYMENT_TYPES,
  STAGE_LABELS,
  activeFilters,
  dateBounds,
  dateLabel,
  isFiltered,
  paymentsHref,
  readPaymentFilters,
  statusesFor,
} from '../lib/payment-filters';

const read = (query: string) => {
  const sp = new URLSearchParams(query);
  return readPaymentFilters((key) => sp.get(key));
};

describe('the three lists of Payments', () => {
  it('All · Assessment payments · Package payments, in that order', () => {
    expect(PAYMENT_TYPES.map((t) => t.label)).toEqual(['All', 'Assessment payments', 'Package payments']);
  });

  it('only assessment payments have the assessment stages; package payments have the money statuses only', () => {
    expect(statusesFor('assessment')).toEqual(PAYMENT_LISTS);
    expect(statusesFor('package').map((s) => STAGE_LABELS[s])).toEqual(['Paid', 'Payment not made', 'Refund needed', 'Refunded']);
    expect(statusesFor('all').map((s) => STAGE_LABELS[s])).toEqual(['Paid', 'Payment not made', 'Refund needed', 'Refunded', 'Cancelled']);
    for (const s of ['not_logged_in', 'not_started', 'in_progress', 'completed'] as const) {
      expect(statusesFor('package')).not.toContain(s);
      expect(statusesFor('all')).not.toContain(s);
    }
  });
});

describe('reading the address', () => {
  it('the plain page is All with no filter', () => {
    expect(read('')).toEqual({ type: 'all', filters: NO_FILTERS });
  });

  it('reads the list and every filter', () => {
    expect(read('type=package&status=paid&method=upi&period=month&q=asha&page=3')).toEqual({
      type: 'package',
      filters: { status: 'paid', method: 'upi', period: 'month', from: '', to: '', q: 'asha', page: 3 },
    });
  });

  it('an old link to an assessment list (no type) still opens that list', () => {
    expect(read('status=not_logged_in').type).toBe('assessment');
    expect(read('status=not_logged_in').filters.status).toBe('not_logged_in');
    expect(read('status=refund_needed&q=98765').type).toBe('all');
  });

  it('drops a status the list does not have', () => {
    expect(read('type=package&status=in_progress').filters.status).toBe('all');
    expect(read('type=package&status=cancelled').filters.status).toBe('all');
    expect(read('type=all&status=completed').filters.status).toBe('all');
    expect(read('type=all&status=cancelled').filters.status).toBe('cancelled');
  });

  it('falls back for anything unknown', () => {
    expect(read('type=other&status=x&method=cash&period=year&from=2026-02-30&page=-4')).toEqual({ type: 'all', filters: NO_FILTERS });
  });

  it('own dates win over a ready period', () => {
    const { filters } = read('period=month&from=2026-11-01&to=2026-11-30');
    expect(filters).toMatchObject({ period: 'all', from: '2026-11-01', to: '2026-11-30' });
  });
});

describe('writing the address', () => {
  it('leaves out what is not set', () => {
    expect(paymentsHref('all')).toBe('/payments');
    expect(paymentsHref('package')).toBe('/payments?type=package');
    expect(paymentsHref('assessment', { status: 'not_paid', page: 2 })).toBe('/payments?type=assessment&status=not_paid&page=2');
  });

  it('a list never carries a status it does not have', () => {
    expect(paymentsHref('package', { status: 'completed', method: 'manual' })).toBe('/payments?type=package&method=manual');
  });

  it('carries own dates or a period, never both', () => {
    expect(paymentsHref('all', { period: 'month', from: '2026-11-01' })).toBe('/payments?from=2026-11-01');
    expect(paymentsHref('all', { period: '7d' })).toBe('/payments?period=7d');
  });

  it('what is written is read back the same', () => {
    const filters = { status: 'refunded', method: 'bank_transfer', period: 'all', from: '2026-11-01', to: '2026-11-30', q: 'pay_123', page: 2 } as const;
    expect(read(paymentsHref('package', filters).split('?')[1])).toEqual({ type: 'package', filters });
    expect(paymentsHref('package', filters, '/payments/export').startsWith('/payments/export?type=package&')).toBe(true);
  });
});

describe('dates', () => {
  // 10 Dec 2026, 4:00 pm India time.
  const now = new Date('2026-12-10T10:30:00Z');

  it('a ready period starts at midnight India time', () => {
    expect(dateBounds({ period: 'today', from: '', to: '' }, now)).toEqual({ start: '2026-12-09T18:30:00.000Z', end: null });
    expect(dateBounds({ period: '7d', from: '', to: '' }, now)).toEqual({ start: '2026-12-03T18:30:00.000Z', end: null });
    expect(dateBounds({ period: 'month', from: '', to: '' }, now)).toEqual({ start: '2026-11-30T18:30:00.000Z', end: null });
    expect(dateBounds({ period: 'all', from: '', to: '' }, now)).toEqual({ start: null, end: null });
  });

  it('own dates include both days', () => {
    expect(dateBounds({ period: 'all', from: '2026-11-01', to: '2026-11-30' }, now)).toEqual({
      start: '2026-10-31T18:30:00.000Z',
      end: '2026-11-30T18:30:00.000Z',
    });
    expect(dateBounds({ period: 'all', from: '', to: '2026-11-30' }, now)).toEqual({ start: null, end: '2026-11-30T18:30:00.000Z' });
  });

  it('says the dates in words', () => {
    expect(dateLabel({ period: 'month', from: '', to: '' })).toBe('This month');
    expect(dateLabel({ period: 'all', from: '2026-11-01', to: '2026-11-30' })).toBe('1 Nov 2026 – 30 Nov 2026');
    expect(dateLabel({ period: 'all', from: '2026-11-01', to: '2026-11-01' })).toBe('1 Nov 2026');
    expect(dateLabel({ period: 'all', from: '2026-11-01', to: '' })).toBe('From 1 Nov 2026');
    expect(dateLabel({ period: 'all', from: '', to: '2026-11-30' })).toBe('Up to 30 Nov 2026');
    expect(dateLabel(NO_FILTERS)).toBeNull();
  });
});

describe('filters in use', () => {
  it('one chip per filter, each with what is left when it is removed', () => {
    const filters = { ...NO_FILTERS, status: 'paid', method: 'manual', period: 'month', q: 'asha', page: 4 } as const;
    const chips = activeFilters(filters);
    expect(chips.map((c) => c.label)).toEqual(['Paid', 'Manual', 'This month']);
    expect(chips[0].without).toEqual({ ...filters, status: 'all', page: 1 });
    expect(chips[2].without).toEqual({ ...filters, period: 'all', page: 1 });
  });

  it('a search alone also cuts the list', () => {
    expect(isFiltered(NO_FILTERS)).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, page: 3 })).toBe(false);
    expect(isFiltered({ ...NO_FILTERS, q: 'asha' })).toBe(true);
    expect(isFiltered({ ...NO_FILTERS, from: '2026-11-01' })).toBe(true);
  });
});
