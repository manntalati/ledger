const fmtCache = new Map<string, Intl.NumberFormat>();

function formatter(currency: string, cents: boolean, compact = false): Intl.NumberFormat {
  const key = `${currency}|${cents}|${compact}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : compact ? 1 : 0,
      notation: compact ? 'compact' : 'standard',
    });
    fmtCache.set(key, f);
  }
  return f;
}

let currentCurrency = 'USD';
export function setCurrency(c: string) {
  currentCurrency = c || 'USD';
}

/** $1,234.56 */
export function fmt(cents: number, opts: { cents?: boolean; currency?: string } = {}): string {
  const showCents = opts.cents ?? true;
  return formatter(opts.currency ?? currentCurrency, showCents).format(cents / 100);
}

/** $1,235 (no cents), for headline numbers and chart labels. */
export function fmt0(cents: number): string {
  return formatter(currentCurrency, false).format(Math.round(cents / 100));
}

/** $1.2K, for axis ticks. */
export function fmtCompact(cents: number): string {
  const v = cents / 100;
  if (Math.abs(v) < 1000) return formatter(currentCurrency, false).format(Math.round(v));
  return formatter(currentCurrency, false, true).format(v);
}

/**
 * Parse user input into cents. Accepts "12", "12.5", "$1,234.56", " 3.999 " (rounds).
 * Returns null for anything that is not a positive-or-zero number.
 */
export function parseAmount(input: string | number | null | undefined): number | null {
  if (input == null) return null;
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = input.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(/[$€£¥,\s]/g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') return null;
  const v = Math.round(parseFloat(s) * 100);
  if (!Number.isFinite(v)) return null;
  return negative ? -v : v;
}

/** Cents to an editable string: 1234 -> "12.34", 1200 -> "12" */
export function centsToInput(cents: number): string {
  const v = cents / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

export function pct(n: number, digits = 0): string {
  if (!Number.isFinite(n)) return '–';
  return `${(n * 100).toFixed(digits)}%`;
}
