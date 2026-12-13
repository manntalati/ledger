import type { Frequency, Recurring } from './types';
import { addDays, addMonthsToDate } from './dates';

export function advance(date: string, freq: Frequency, anchorDay?: number): string {
  switch (freq) {
    case 'weekly':
      return addDays(date, 7);
    case 'biweekly':
      return addDays(date, 14);
    case 'monthly':
      return addMonthsToDate(date, 1, anchorDay);
    case 'yearly':
      return addMonthsToDate(date, 12, anchorDay);
  }
}

/** Day-of-month the schedule was created around, so Jan 31 → Feb 28 → Mar 31 (not Mar 28). */
export function anchorOf(rec: Pick<Recurring, 'nextDate' | 'anchorDay'>): number {
  return rec.anchorDay ?? Number(rec.nextDate.slice(8, 10));
}

/** Every date from rec.nextDate up to and including `until`. Capped to avoid runaway loops. */
export function occurrencesThrough(rec: Recurring, until: string, max = 60): string[] {
  const out: string[] = [];
  let d = rec.nextDate;
  const anchor = anchorOf(rec);
  while (d <= until && out.length < max) {
    out.push(d);
    d = advance(d, rec.frequency, anchor);
  }
  return out;
}

/** Occurrences that fall strictly after `after` and on/before `until`. */
export function occurrencesBetween(rec: Recurring, after: string, until: string): string[] {
  return occurrencesThrough(rec, until).filter((d) => d > after);
}

export function nextAfter(rec: Recurring, date: string): string {
  let d = rec.nextDate;
  const anchor = anchorOf(rec);
  let guard = 0;
  while (d <= date && guard++ < 1000) d = advance(d, rec.frequency, anchor);
  return d;
}

export const FREQ_LABEL: Record<Frequency, string> = {
  weekly: 'Weekly',
  biweekly: 'Every 2 weeks',
  monthly: 'Monthly',
  yearly: 'Yearly',
};

/** Rough monthly cost, for "your subscriptions cost $X/mo". */
export function monthlyEquivalent(rec: Pick<Recurring, 'amount' | 'frequency'>): number {
  switch (rec.frequency) {
    case 'weekly':
      return Math.round((rec.amount * 52) / 12);
    case 'biweekly':
      return Math.round((rec.amount * 26) / 12);
    case 'monthly':
      return rec.amount;
    case 'yearly':
      return Math.round(rec.amount / 12);
  }
}
