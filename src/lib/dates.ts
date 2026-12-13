// Local-calendar date helpers. Dates are 'YYYY-MM-DD'; months are 'YYYY-MM'.

const pad = (n: number) => String(n).padStart(2, '0');

export function toISO(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function today(): string {
  return toISO(new Date());
}

export function parseISO(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function currentMonth(): string {
  return monthOf(today());
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function addDays(date: string, n: number): string {
  const d = parseISO(date);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

/** Clamp a day-of-month into a given month: day 31 in February -> 28/29. */
export function dateInMonth(month: string, day: number): string {
  const d = Math.min(Math.max(1, day), daysInMonth(month));
  return `${month}-${pad(d)}`;
}

/** Same day-of-month, n months later, clamped (Jan 31 + 1 month = Feb 28). Keeps the original intended day. */
export function addMonthsToDate(date: string, n: number, intendedDay?: number): string {
  const day = intendedDay ?? Number(date.slice(8, 10));
  return dateInMonth(addMonths(monthOf(date), n), day);
}

export function monthRange(month: string): { start: string; end: string } {
  return { start: `${month}-01`, end: `${month}-${pad(daysInMonth(month))}` };
}

export function daysBetween(a: string, b: string): number {
  const ms = parseISO(b).getTime() - parseISO(a).getTime();
  return Math.round(ms / 86_400_000);
}

const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const longMonthNames = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function monthLabel(month: string, long = false): string {
  const [y, m] = month.split('-').map(Number);
  const name = (long ? longMonthNames : monthNames)[m - 1];
  return long ? `${name} ${y}` : name;
}

export function monthLabelWithYear(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${monthNames[m - 1]} ${y}`;
}

const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function dayLabel(date: string, ref: string = today()): string {
  if (date === ref) return 'Today';
  if (date === addDays(ref, -1)) return 'Yesterday';
  const d = parseISO(date);
  const base = `${weekday[d.getDay()]}, ${monthNames[d.getMonth()]} ${d.getDate()}`;
  return date.slice(0, 4) === ref.slice(0, 4) ? base : `${base}, ${d.getFullYear()}`;
}

export function shortDate(date: string): string {
  const d = parseISO(date);
  return `${monthNames[d.getMonth()]} ${d.getDate()}`;
}

/** Next date on or after `from` whose day-of-month is `day` (clamped to month length). */
export function nextDayOfMonth(day: number, from: string): string {
  const m = monthOf(from);
  const candidate = dateInMonth(m, day);
  return candidate >= from ? candidate : dateInMonth(addMonths(m, 1), day);
}

/** Most recent date on or before `from` whose day-of-month is `day` (clamped to month length). */
export function prevDayOfMonth(day: number, from: string): string {
  const m = monthOf(from);
  const candidate = dateInMonth(m, day);
  return candidate <= from ? candidate : dateInMonth(addMonths(m, -1), day);
}
