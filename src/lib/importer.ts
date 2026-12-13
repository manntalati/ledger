// Universal importer: gets your existing data in, whatever shape it's in.
//
// Accepts, pasted or as a file:
//   • JSON in practically any layout: an array of expenses, { expenses: [...], income: [...],
//     categories: [...] }, objects keyed by id, month buckets, or a key/value storage dump whose
//     values are JSON strings (the way a Claude artifact's saved data usually looks)
//   • CSV / TSV / semicolon files with a header row: bank and card exports, spreadsheets, tables
//     copied out of a page
//   • Ledger's own backup file (handled as a restore)
//
// Field names are matched loosely ("amount", "cost", "price", "amountCents", ...; "date",
// "createdAt", "timestamp", ...). Categories are mapped onto Ledger's by name and synonyms, or
// created fresh with their own color, and budgets come along when the source has them.

import type { Account, AccountType, BackupFile, Category, CategoryKind, Transaction } from './types';
import { nextFreeColor } from './types';
import { validateBackup } from './backup';
import { parseCSV, dedupeKey } from './csv';
import { parseAmount } from './money';
import { toISO } from './dates';
import { looksLikeCardPayment, classifier, AUTO_SELECT_THRESHOLD } from './classifier';
import { uid } from './id';

export type Direction = 'out' | 'in' | 'unknown';

export interface SourceRow {
  date: string;
  description: string;
  /** Positive cents. */
  amount: number;
  /** The source number was negative (in bank exports the sign carries the direction). */
  negative: boolean;
  /** From an explicit type/flag column, or the name of the list the row came from. */
  direction: Direction;
  category?: string;
  account?: string;
  note?: string;
}

export interface SourceCategory {
  name: string;
  budget?: number | null;
  emoji?: string;
}

export interface ParsedImport {
  format: 'json' | 'csv';
  rows: SourceRow[];
  categories: SourceCategory[];
  /** Records that looked like transactions but had no usable date or amount. */
  dropped: number;
}

export type ParseResult =
  | { kind: 'backup'; backup: BackupFile }
  | { kind: 'rows'; data: ParsedImport }
  | { kind: 'error'; message: string };

// ---------------------------------------------------------------- field names

const norm = (k: string) => k.toLowerCase().replace(/[^a-z]/g, '');

const KEYS = {
  date: ['date', 'transactiondate', 'transdate', 'postingdate', 'postdate', 'posteddate', 'createdat', 'created', 'createdon', 'timestamp', 'time', 'datetime', 'day', 'when', 'spentat', 'spenton', 'occurredat', 'dateadded', 'addedon', 'purchasedate', 'paidon', 'ts'],
  cents: ['amountcents', 'cents', 'amountincents', 'valuecents', 'pricecents', 'costcents', 'totalcents'],
  amount: ['amount', 'amt', 'value', 'cost', 'price', 'total', 'sum', 'spent', 'money', 'charge', 'amountusd', 'usd', 'dollars', 'transactionamount'],
  debit: ['debit', 'debits', 'withdrawal', 'withdrawals', 'moneyout', 'paidout', 'outflow', 'debitamount'],
  credit: ['credit', 'credits', 'deposit', 'deposits', 'moneyin', 'paidin', 'inflow', 'creditamount'],
  description: ['description', 'desc', 'merchant', 'merchantname', 'payee', 'vendor', 'store', 'name', 'title', 'item', 'label', 'what', 'place', 'shop', 'details', 'narrative', 'transaction', 'expense', 'for', 'purpose', 'reason', 'text'],
  category: ['category', 'categoryname', 'cat', 'group', 'bucket', 'tag', 'tags', 'categories', 'categorylabel', 'catname'],
  categoryId: ['categoryid', 'catid', 'categorykey', 'categoryref'],
  type: ['type', 'kind', 'transactiontype', 'txtype', 'txntype', 'direction', 'flow', 'entrytype', 'sign', 'inout'],
  isIncome: ['isincome', 'income'],
  isExpense: ['isexpense'],
  account: ['account', 'accountname', 'paymentmethod', 'method', 'card', 'paidwith', 'paymenttype', 'wallet', 'bank', 'payment', 'paidby'],
  note: ['note', 'notes', 'comment', 'comments', 'memo', 'remarks'],
} as const;

type Field = keyof typeof KEYS;

function keyIndex(o: Record<string, unknown>): Map<string, string> {
  const m = new Map<string, string>();
  for (const k of Object.keys(o)) if (!m.has(norm(k))) m.set(norm(k), k);
  return m;
}

function pick(o: Record<string, unknown>, idx: Map<string, string>, field: Field): unknown {
  for (const k of KEYS[field]) {
    const orig = idx.get(k);
    if (orig !== undefined) {
      const v = o[orig];
      if (v !== undefined && v !== null && v !== '') return v;
    }
  }
  return undefined;
}

function field(o: Record<string, unknown>, idx: Map<string, string>, ...names: string[]): unknown {
  for (const n of names) {
    const k = idx.get(n);
    if (k !== undefined && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  }
  return undefined;
}

// ---------------------------------------------------------------- dates

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function ymd(y: number, m: number, d: number): string | null {
  if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Turn almost any date representation into a local 'YYYY-MM-DD'. */
export function parseFlexibleDate(v: unknown, now: Date = new Date()): string | null {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  if (typeof v === 'number' || (typeof v === 'string' && /^\d{9,13}$/.test(v.trim()))) {
    const n = Number(v);
    const ms = n > 1e12 ? n : n > 1e9 ? n * 1000 : NaN; // epoch milliseconds or seconds
    return Number.isFinite(ms) ? toISO(new Date(ms)) : null;
  }
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : toISO(v);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.seconds === 'number') return parseFlexibleDate(o.seconds, now); // Firestore
    if (o.$date) return parseFlexibleDate(o.$date, now); // Mongo
    return null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d/.test(s)) {
    // With an explicit zone, convert to your local day; without one, the written date is what was meant.
    if (/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      const d = new Date(s.replace(' ', 'T'));
      return Number.isNaN(d.getTime()) ? null : toISO(d);
    }
    return ymd(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10));
  }
  m = s.match(/^(\d{4})[/.](\d{1,2})[/.](\d{1,2})/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})([/.-])(\d{1,2})[/.-](\d{2,4})\b/);
  if (m) {
    let y = +m[4];
    if (y < 100) y += 2000;
    const a = +m[1];
    const b = +m[3];
    // US M/D/Y, except D.M.Y with dots (European) or when the first number can't be a month
    return a > 12 || (m[2] === '.' && b <= 12) ? ymd(y, b, a) : ymd(y, a, b);
  }
  const yearless = (mo: number, d: number) => {
    let y = now.getFullYear();
    const cand = ymd(y, mo, d);
    if (cand && cand > toISO(now)) y -= 1; // "Dec 28" read in January means last year
    return ymd(y, mo, d);
  };
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})$/);
  if (m) return yearless(+m[1], +m[2]);
  // "Dec 12, 2026", "December 12", "Thu Dec 12 2026"
  m = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b,?(?:\s+(\d{4}))?/);
  if (m && MONTHS.includes(m[1].slice(0, 3).toLowerCase())) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1;
    return m[3] ? ymd(+m[3], mo, +m[2]) : yearless(mo, +m[2]);
  }
  // "12 Dec 2026", "5th March"
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?(?:\s+(\d{4}))?/);
  if (m && MONTHS.includes(m[2].slice(0, 3).toLowerCase())) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
    return m[3] ? ymd(+m[3], mo, +m[1]) : yearless(mo, +m[1]);
  }
  if (!/\d/.test(s)) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : toISO(new Date(t));
}

// ---------------------------------------------------------------- values

function money(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) : null;
  if (typeof v === 'string') {
    let t = v.replace(/[A-Za-z]/g, '').replace(/−/g, '-').trim();
    // Decimal comma ("12,50", "1.234,50") as written in much of Europe
    if (/,\d{1,2}\)?$/.test(t) && !/\.\d{1,2}\)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    return parseAmount(t);
  }
  return null;
}

function text(v: unknown): string | undefined {
  if (v == null || typeof v === 'boolean') return undefined;
  if (typeof v === 'string') return v.trim() || undefined;
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return text(o.name ?? o.label ?? o.title ?? o.value);
  }
  return undefined;
}

const IN_RE = /^(in|\+|cr)$|\b(income|credit|credits|deposit|deposits|earnings?|salary|revenue|refunds?|returns?|inflow|received|paycheck|gain)\b/;
const OUT_RE = /^(out|-|dr)$|\b(expenses?|debit|debits|spend|spending|spent|purchases?|withdrawal|outflow|costs?|sale|charge)\b/;
/** Values a bank puts in its "Type" column that say nothing about the category. */
const BANK_TYPE_WORDS = /^(payment|adjustment|fee|transfer|ach|pos|atm|check|cheque|debit card|credit card|card|online|other|misc|pending|posted|cleared)$/i;

function directionOf(v: unknown): Direction {
  if (typeof v === 'boolean') return v ? 'in' : 'out';
  const s = text(v)?.toLowerCase();
  if (!s) return 'unknown';
  if (IN_RE.test(s)) return 'in';
  if (OUT_RE.test(s)) return 'out';
  return 'unknown';
}

/** The name of the list a row was found in can say which way the money went. */
function directionOfListName(path: string): Direction {
  const key = path.split(/[.[\]{}]+/).filter(Boolean).pop()?.toLowerCase() ?? '';
  if (/income|earning|deposit|revenue|paycheck|salar|inflow|credits/.test(key)) return 'in';
  if (/expense|spend|purchase|outflow|debits|payments|bills/.test(key)) return 'out';
  return 'unknown';
}

// ---------------------------------------------------------------- JSON walking

function maybeJSON(v: unknown): unknown {
  if (typeof v === 'string') {
    const t = v.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try {
        return JSON.parse(t);
      } catch {
        return v;
      }
    }
  }
  return v;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

interface Candidate {
  path: string;
  items: Record<string, unknown>[];
}

/** Every list of records anywhere in the tree (arrays, or maps keyed by id), decoding JSON-in-strings. */
function collect(node: unknown, path: string, depth: number, out: Candidate[]) {
  if (depth > 8) return;
  node = maybeJSON(node);
  if (Array.isArray(node)) {
    const decoded = node.map(maybeJSON);
    const objs = decoded.filter(isObj);
    if (objs.length && objs.length >= node.length * 0.8) out.push({ path, items: objs });
    decoded.forEach((el) => collect(el, `${path}[]`, depth + 1, out));
  } else if (isObj(node)) {
    const entries = Object.entries(node).map(([k, v]) => [k, maybeJSON(v)] as const);
    const objs = entries.map(([, v]) => v).filter(isObj);
    if (objs.length >= 2 && objs.length === entries.length) out.push({ path: `${path}{}`, items: objs });
    for (const [k, v] of entries) collect(v, `${path}.${k}`, depth + 1, out);
  }
}

function hasField(o: Record<string, unknown>, f: Field): boolean {
  return pick(o, keyIndex(o), f) !== undefined;
}

function txScore(c: Candidate): number {
  let amt = 0;
  let date = 0;
  for (const o of c.items) {
    if (hasField(o, 'amount') || hasField(o, 'cents') || hasField(o, 'debit') || hasField(o, 'credit')) amt++;
    if (hasField(o, 'date')) date++;
  }
  const n = c.items.length;
  let s = (amt / n) * (0.4 + 0.6 * (date / n));
  if (/transaction|expense|entr|record|spend|purchase|history|log|activity|income/i.test(c.path)) s *= 1.1;
  // Lists of plans rather than things that happened
  if (/budget|goal|recurr|subscri|categor|limit|target|saving|template|schedul/i.test(c.path)) s *= 0.5;
  return Math.min(1, s);
}

interface CategoryInfo {
  /** Source id -> name, from lists found under a categories/budgets key. */
  strong: Map<string, string>;
  /** Source id -> name, from any {id, name} record (fallback for categoryId lookups). */
  weak: Map<string, string>;
  list: SourceCategory[];
}

/** Category lists: [{ id, name, budget }], ["Food", "Rent"], or budget maps like { Food: 200, Rent: 900 }. */
function findCategories(root: unknown): CategoryInfo {
  const info: CategoryInfo = { strong: new Map(), weak: new Map(), list: [] };
  const add = (c: SourceCategory) => {
    const prev = info.list.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
    if (!prev) info.list.push(c);
    else {
      prev.budget ||= c.budget;
      prev.emoji ||= c.emoji;
    }
  };
  const fromRecord = (o: Record<string, unknown>, fallbackName: string | undefined, catKey: boolean, id?: string) => {
    const idx = keyIndex(o);
    if (hasField(o, 'date') && (hasField(o, 'amount') || hasField(o, 'cents'))) return; // a transaction
    const name = text(field(o, idx, 'name', 'label', 'title', 'category', 'categoryname')) ?? fallbackName;
    if (!name) return;
    const recId = text(field(o, idx, 'id', 'key', 'slug', 'value')) ?? id;
    if (recId) (catKey ? info.strong : info.weak).set(recId, name);
    const b = field(o, idx, 'budget', 'monthlybudget', 'limit', 'budgetamount', 'monthlylimit', 'cap', 'max', ...(catKey ? ['amount'] : []));
    const icon = text(field(o, idx, 'emoji', 'icon'));
    if (catKey || b !== undefined)
      add({
        name,
        budget: b !== undefined ? money(b) : null,
        emoji: icon && /\p{Extended_Pictographic}/u.test(icon) ? icon : undefined,
      });
  };
  const walk = (node: unknown, key: string, depth: number) => {
    if (depth > 8) return;
    node = maybeJSON(node);
    const catKey = /categor|budget|bucket/i.test(key);
    const budgetKey = /budget|limit|cap/i.test(key);
    if (Array.isArray(node)) {
      for (const el of node.map(maybeJSON)) {
        if (catKey && typeof el === 'string' && el.trim()) add({ name: el.trim() });
        else if (isObj(el)) fromRecord(el, undefined, catKey);
        walk(el, key, depth + 1);
      }
    } else if (isObj(node)) {
      const entries = Object.entries(node).map(([k, v]) => [k, maybeJSON(v)] as const);
      if (catKey && entries.length && entries.every(([, v]) => typeof v === 'number' || (typeof v === 'string' && money(v) != null))) {
        // { Food: 200, Rent: 900 }: budgets under a budget key, otherwise just names (e.g. totals)
        for (const [k, v] of entries) add({ name: k, budget: budgetKey ? money(v) : null });
        return;
      }
      if (catKey && entries.length && entries.every(([, v]) => isObj(v)))
        for (const [k, v] of entries) fromRecord(v as Record<string, unknown>, k, true, k);
      for (const [k, v] of entries) walk(v, k, depth + 1);
    }
  };
  walk(root, '', 0);
  return info;
}

/** Account id -> name, for transactions that reference accounts by id. */
function findAccounts(root: unknown): Map<string, string> {
  const m = new Map<string, string>();
  const walk = (node: unknown, key: string, depth: number) => {
    if (depth > 8) return;
    node = maybeJSON(node);
    if (Array.isArray(node)) {
      const decoded = node.map(maybeJSON);
      if (/account|card|wallet|method/i.test(key))
        for (const el of decoded)
          if (isObj(el)) {
            const idx = keyIndex(el);
            const id = text(field(el, idx, 'id', 'key'));
            const name = text(field(el, idx, 'name', 'label', 'title'));
            if (id && name) m.set(id, name);
          }
      decoded.forEach((el) => walk(el, key, depth + 1));
    } else if (isObj(node)) for (const [k, v] of Object.entries(node)) walk(v, k, depth + 1);
  };
  walk(root, '', 0);
  return m;
}

interface RowContext {
  cats: CategoryInfo;
  accById: Map<string, string>;
  hint: Direction;
  now: Date;
}

function rowFrom(o: Record<string, unknown>, ctx: RowContext): SourceRow | null {
  const idx = keyIndex(o);
  const date = parseFlexibleDate(pick(o, idx, 'date'), ctx.now);

  let amount: number | null = null;
  let direction: Direction = 'unknown';
  const cents = pick(o, idx, 'cents');
  if (cents !== undefined) {
    const c = money(cents);
    amount = c == null ? null : Math.round(c / 100);
  }
  if (amount == null) {
    const a = pick(o, idx, 'amount');
    if (a !== undefined) amount = money(a);
  }
  if (amount == null) {
    const d = money(pick(o, idx, 'debit'));
    const c = money(pick(o, idx, 'credit'));
    if (d) {
      amount = -Math.abs(d);
      direction = 'out';
    } else if (c) {
      amount = Math.abs(c);
      direction = 'in';
    }
  }
  if (!date || amount == null || amount === 0) return null;

  // An explicit type or flag beats the list name, which beats the sign (resolved later).
  if (direction === 'unknown') direction = ctx.hint;
  const typeVal = pick(o, idx, 'type');
  let typeAsCategory: string | undefined;
  const fromType = directionOf(typeVal);
  if (fromType !== 'unknown') direction = fromType;
  else if (typeVal !== undefined && typeof typeVal !== 'boolean') {
    const t = text(typeVal);
    if (t && !BANK_TYPE_WORDS.test(t)) typeAsCategory = t; // some apps call the category "type"
  }
  const inc = pick(o, idx, 'isIncome');
  if (typeof inc === 'boolean') direction = inc ? 'in' : 'out';
  const exp = pick(o, idx, 'isExpense');
  if (typeof exp === 'boolean') direction = exp ? 'out' : 'in';

  const lookup = (id: string) => ctx.cats.strong.get(id) ?? ctx.cats.weak.get(id);
  let category: string | undefined;
  const catId = pick(o, idx, 'categoryId');
  if (catId !== undefined) category = lookup(String(catId)) ?? text(catId);
  if (!category) {
    const t = text(pick(o, idx, 'category'));
    category = t ? (ctx.cats.strong.get(t) ?? t) : undefined;
  }
  category ??= typeAsCategory;

  let note = text(pick(o, idx, 'note'));
  let description = text(pick(o, idx, 'description'));
  if (!description && note) {
    description = note;
    note = undefined;
  }
  description ??= category ?? 'Imported';

  let account = text(pick(o, idx, 'account'));
  if (account && ctx.accById.has(account)) account = ctx.accById.get(account);

  return {
    date,
    description,
    amount: Math.abs(amount),
    negative: amount < 0,
    direction,
    category,
    account,
    note: note && note !== description ? note : undefined,
  };
}

// ---------------------------------------------------------------- entry point

export function parseImport(input: string, now: Date = new Date()): ParseResult {
  const raw = input.trim();
  if (!raw) return { kind: 'error', message: 'Nothing to import yet. Paste your data or choose a file.' };

  let json: unknown = undefined;
  if (/^[[{"]/.test(raw)) {
    try {
      json = JSON.parse(raw);
      for (let i = 0; i < 3 && typeof json === 'string'; i++) json = JSON.parse(json as string); // double-encoded
    } catch {
      json = undefined;
    }
  }
  if (json !== undefined) return parseJSON(json, now);
  return parseTable(raw, now);
}

function parseJSON(json: unknown, now: Date): ParseResult {
  if (validateBackup(json)) return { kind: 'backup', backup: json };
  const cats = findCategories(json);
  const accById = findAccounts(json);
  const cands: Candidate[] = [];
  collect(json, '', 0, cands);
  const scored = cands.map((c) => ({ c, s: txScore(c) })).filter((x) => x.s >= 0.2);
  if (!scored.length)
    return {
      kind: 'error',
      message: 'Couldn’t find any transactions in that JSON. It needs a list of items that each have an amount and a date.',
    };
  // Every strong list counts (expenses + income, or one list per month); otherwise the best guess.
  const best = Math.max(...scored.map((x) => x.s));
  const chosen = scored
    .filter((x) => x.s >= Math.min(0.6, best))
    .sort((a, b) => b.c.items.length - a.c.items.length);

  const rows: SourceRow[] = [];
  let dropped = 0;
  const taken = new Set<string>();
  for (const { c } of chosen) {
    const mine = new Set<string>();
    const ctx: RowContext = { cats, accById, hint: directionOfListName(c.path), now };
    for (const o of c.items) {
      // The same record can appear in two lists (e.g. "all" and "recent"); count it once.
      const sig = JSON.stringify(o);
      if (taken.has(sig)) continue;
      mine.add(sig);
      const r = rowFrom(o, ctx);
      if (r) rows.push(r);
      else dropped++;
    }
    mine.forEach((s) => taken.add(s));
  }
  if (!rows.length) return { kind: 'error', message: 'Found records, but none had both a date and an amount.' };
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { kind: 'rows', data: { format: 'json', rows, categories: cats.list, dropped } };
}

function parseTable(raw: string, now: Date): ParseResult {
  const table = parseCSV(raw);
  let header = -1;
  for (let i = 0; i < Math.min(12, table.length); i++) {
    const idx = new Set(table[i].map((h) => norm(h)));
    const has = (f: Field) => KEYS[f].some((k) => idx.has(k));
    if (has('date') && (has('amount') || has('cents') || has('debit') || has('credit'))) {
      header = i;
      break;
    }
  }
  if (header < 0)
    return {
      kind: 'error',
      message: 'Couldn’t find a header row with a date column and an amount column. Include the first row with the column names.',
    };
  const names = table[header].map((h, j) => h.trim() || `col${j}`);
  const ctx: RowContext = { cats: { strong: new Map(), weak: new Map(), list: [] }, accById: new Map(), hint: 'unknown', now };
  const rows: SourceRow[] = [];
  let dropped = 0;
  for (const cells of table.slice(header + 1)) {
    const o: Record<string, unknown> = {};
    names.forEach((n, j) => (o[n] = cells[j]?.trim() ?? ''));
    const r = rowFrom(o, ctx);
    if (r) rows.push(r);
    else dropped++;
  }
  if (!rows.length) return { kind: 'error', message: 'No rows with both a date and an amount were found.' };
  return { kind: 'rows', data: { format: 'csv', rows, categories: [], dropped } };
}

// ---------------------------------------------------------------- mapping onto Ledger

const RULES: [RegExp, string][] = [
  [/\b(grocer\w*|supermarket|food shopping)\b/, 'groceries'],
  [/\b(rent|housing|home|mortgage|apartment|lease|hoa)\b/, 'housing'],
  [/\b(dining|restaurants?|food|eat\w*|takeout|take out|coffee|cafe|drinks?|bars?|lunch|dinner|breakfast|snacks?|meals?|delivery)\b/, 'dining'],
  [/\b(travel|trips?|vacation|flights?|hotels?|airfare|airlines?)\b/, 'travel'],
  [/\b(transport\w*|transit|commut\w*|gas|fuel|car|auto\w*|uber|lyft|parking|rides?|bus|train|metro|taxi)\b/, 'transport'],
  [/\b(subscriptions?|streaming|memberships?|software|apps?)\b/, 'subscriptions'],
  [/\b(bills?|utilit\w*|phone|internet|electric\w*|water|wifi|cell)\b/, 'utilities'],
  [/\b(health\w*|medical|doctor|pharmacy|medicine|fitness|gym|wellness|dental)\b/, 'health'],
  [/\b(shop\w*|cloth\w*|apparel|amazon|retail|merch\w*|electronics|household)\b/, 'shopping'],
  [/\b(entertain\w*|fun|movies?|games?|going out|nightlife|hobb\w*|concerts?|events?|leisure|party)\b/, 'entertainment'],
  [/\b(educat\w*|school|tuition|books?|class\w*|courses?|textbooks?|college|university)\b/, 'education'],
  [/\b(personal\w*|beauty|hair\w*|self ?care|grooming|cosmetics?)\b/, 'personal'],
  [/\b(gifts?|donat\w*|charit\w*|presents?)\b/, 'gifts'],
  [/\b(fees?|interest|charges?|penalt\w*)\b/, 'fees'],
  [/\b(misc\w*|other|general|uncategori\w*|random)\b/, 'other'],
];
const INCOME_RULES: [RegExp, string][] = [
  [/\b(refunds?|reimburs\w*|returns?|cash ?back)\b/, 'refunds'],
  [/\b(side|freelance|gigs?|hustle|business|tutor\w*)\b/, 'side'],
  [/\b(family|parents?|allowance|scholarships?|aid|grants?|gifts?)\b/, 'support'],
  [/\b(interest|dividends?|invest\w*)\b/, 'interest'],
  [/\b(salary|paycheck|pay|wages?|income|job|work|payroll|stipend)\b/, 'salary'],
];
/** A category label that only makes sense for money coming in. */
const INCOME_LABEL = /\b(income|salary|paycheck|wages?|payroll|stipend|refunds?|reimburs\w*|allowance|dividends?|earnings?|deposits?)\b/i;

const words = (s: string) => ` ${s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** The Ledger category a source label means: exact name first, then synonyms, then your own by first word. */
export function matchCategory(label: string, kind: CategoryKind, categories: Category[]): string | null {
  const active = categories.filter((c) => c.kind === kind && !c.archived);
  const w = words(label);
  if (!w.trim()) return null;
  const exact = active.find((c) => words(c.name) === w);
  if (exact) return exact.id;
  for (const [re, key] of kind === 'income' ? INCOME_RULES : RULES) {
    if (re.test(w)) {
      const c = active.find((x) => x.builtinKey === key || (key === 'other' && (x.id === 'cat-other' || /^other$/i.test(x.name))));
      if (c) return c.id;
    }
  }
  const first = w.trim().split(' ')[0];
  const partial = first.length >= 4 ? active.find((c) => words(c.name).trim().split(' ')[0] === first) : undefined;
  return partial?.id ?? null;
}

const EMOJI_RULES: [RegExp, string][] = [
  [/coffee|cafe/, '☕'], [/pet|dog|\bcat\b/, '🐾'], [/baby|kid|child/, '👶'], [/gym|fitness|sport/, '🏋️'],
  [/game|gaming/, '🎮'], [/music|concert/, '🎵'], [/book|school|class|tuition/, '📚'], [/phone|mobile/, '📱'],
  [/gift|present/, '🎁'], [/travel|trip|flight/, '✈️'], [/beauty|makeup|hair/, '💄'], [/cloth|apparel|fashion/, '👕'],
  [/alcohol|drink|\bbars?\b|beer|wine/, '🍺'], [/food|dining|eat|restaurant|lunch|dinner/, '🍔'], [/tech|software|computer/, '💻'],
  [/home|rent|house/, '🏠'], [/invest|stock|crypto/, '📈'], [/insurance/, '🛡️'], [/tax/, '🧾'], [/saving/, '🐷'],
  [/loan|debt/, '🏦'], [/health|medical|doctor/, '🩺'], [/laundry|clean/, '🧺'], [/car|gas|uber|transport/, '🚗'],
  [/grocer/, '🛒'], [/shop/, '🛍️'], [/subscri|stream/, '📺'], [/bill|utilit/, '💡'], [/date|love|partner/, '❤️'],
  [/work|job|salary|pay/, '💼'], [/fun|entertain|party/, '🎉'],
];

export function guessEmoji(label: string): string {
  const w = label.toLowerCase();
  for (const [re, e] of EMOJI_RULES) if (re.test(w)) return e;
  return '🏷️';
}

export function titleCase(s: string): string {
  const t = s.trim();
  return t === t.toLowerCase() ? t.replace(/\b\w/g, (c) => c.toUpperCase()) : t;
}

export function guessAccountType(label: string): AccountType {
  const w = label.toLowerCase();
  if (/credit|visa|master|amex|american express|discover|freedom|sapphire|venture|quicksilver|citi|capital one|apple card/.test(w)) return 'credit';
  if (/debit|checking|bank/.test(w)) return 'checking';
  if (/cash/.test(w)) return 'cash';
  if (/saving/.test(w)) return 'savings';
  if (/card/.test(w)) return 'credit';
  return 'checking';
}

export function matchAccount(label: string, accounts: Account[]): string | null {
  const w = words(label);
  const active = accounts.filter((a) => !a.archived);
  const hit =
    active.find((a) => words(a.name) === w) ??
    active.find((a) => words(a.name).includes(w) || w.includes(words(a.name))) ??
    (/\bcash\b/.test(w) ? active.find((a) => a.type === 'cash') : undefined) ??
    (/\b(debit|checking|bank)\b/.test(w) ? active.find((a) => a.type === 'checking') : undefined);
  return hit?.id ?? null;
}

export interface DirectionOptions {
  /** For rows without a type: negative numbers are spending (bank convention) or income. */
  negativeIsExpense: boolean;
  /** When the data has no negative numbers: what rows without a type are. */
  untypedAs: 'out' | 'in';
}

export interface ImportOptions extends DirectionOptions {
  /** Source category label (lower-cased) -> existing category id, or 'new'. */
  categoryMap: Record<string, string>;
  /** Source account label (lower-cased) -> existing account id, or 'new'. */
  accountMap: Record<string, string>;
  /** Account for rows that don't name one. */
  defaultAccountId: string;
  /** Account card payments come from, for payments found in a card's history ('' = skip them). */
  payFromId: string;
  /** Skip card payments found in a bank account's history (they're not spending). */
  skipCardPayments: boolean;
}

/** Whether the sign carries direction: any negative numbers at all. */
export function hasNegatives(data: ParsedImport): boolean {
  return data.rows.some((r) => r.negative);
}

/** Rows whose direction has to come from the sign or a default. */
export function untypedCount(data: ParsedImport): number {
  return data.rows.filter((r) => r.direction === 'unknown').length;
}

/**
 * Which sign means spending. Rows with an explicit type show the file's convention; otherwise
 * purchases are the majority (true for card and bank exports alike).
 */
export function guessNegativeIsExpense(data: ParsedImport): boolean {
  let bankStyle = 0;
  let cardStyle = 0;
  let neg = 0;
  let pos = 0;
  for (const r of data.rows) {
    if (r.direction === 'out') r.negative ? bankStyle++ : cardStyle++;
    else if (r.direction === 'in') r.negative ? cardStyle++ : bankStyle++;
    else r.negative ? neg++ : pos++;
  }
  // Only meaningful when typed rows actually use both signs' convention (not all-positive amounts).
  const typedNegatives = data.rows.some((r) => r.direction !== 'unknown' && r.negative);
  if (typedNegatives && bankStyle !== cardStyle) return bankStyle > cardStyle;
  return neg >= pos;
}

export function resolveDirection(r: SourceRow, opts: DirectionOptions, negatives: boolean): 'out' | 'in' {
  if (r.direction !== 'unknown') return r.direction;
  if (negatives) return r.negative === opts.negativeIsExpense ? 'out' : 'in';
  if (r.category && INCOME_LABEL.test(r.category)) return 'in';
  return opts.untypedAs;
}

export interface SourceLabel {
  key: string;
  label: string;
  kind: CategoryKind;
  count: number;
  total: number;
  budget?: number | null;
  emoji?: string;
}

/** Distinct category labels in the source, the kind they're mostly used as, and any budget. */
export function sourceCategoryLabels(data: ParsedImport, opts: DirectionOptions): SourceLabel[] {
  const neg = hasNegatives(data);
  const m = new Map<string, { label: string; count: number; total: number; out: number }>();
  for (const r of data.rows) {
    if (!r.category) continue;
    const key = r.category.toLowerCase();
    let e = m.get(key);
    if (!e) m.set(key, (e = { label: r.category, count: 0, total: 0, out: 0 }));
    e.count++;
    e.total += r.amount;
    if (resolveDirection(r, opts, neg) === 'out') e.out++;
  }
  const out: SourceLabel[] = [...m.entries()].map(([key, e]) => ({
    key,
    label: e.label,
    count: e.count,
    total: e.total,
    kind: e.out >= e.count / 2 ? 'expense' : 'income',
  }));
  for (const c of data.categories) {
    const key = c.name.toLowerCase();
    const e = out.find((x) => x.key === key);
    if (e) {
      e.budget = c.budget;
      e.emoji = c.emoji;
    } else if (c.budget) out.push({ key, label: c.name, kind: 'expense', count: 0, total: 0, budget: c.budget, emoji: c.emoji });
  }
  return out.sort((a, b) => b.total - a.total || (b.budget ?? 0) - (a.budget ?? 0));
}

export function sourceAccountLabels(data: ParsedImport) {
  const m = new Map<string, { label: string; count: number }>();
  for (const r of data.rows) {
    if (!r.account) continue;
    const key = r.account.toLowerCase();
    const e = m.get(key) ?? { label: r.account, count: 0 };
    e.count++;
    m.set(key, e);
  }
  return [...m.entries()].map(([key, e]) => ({ key, ...e })).sort((a, b) => b.count - a.count);
}

export type RowStatus = 'ok' | 'duplicate' | 'card-payment-skipped';

export interface PlannedRow {
  row: SourceRow;
  tx: Transaction;
  status: RowStatus;
}

export interface ImportPlan {
  rows: PlannedRow[];
  newCategories: Category[];
  newAccounts: Account[];
  budgetUpdates: { id: string; budget: number }[];
  /** What will be written: rows with status 'ok'. */
  transactions: Transaction[];
  uncategorized: number;
  /** Every category the plan refers to (existing + new), for display. */
  categories: Category[];
  accounts: Account[];
  /** Source label key -> the category / account it maps to. */
  categoryFor: Record<string, string>;
  accountFor: Record<string, string>;
}

export function buildImportPlan(
  data: ParsedImport,
  opts: ImportOptions,
  existing: { txs: Transaction[]; categories: Category[]; accounts: Account[] },
): ImportPlan {
  const neg = hasNegatives(data);
  const allCats = [...existing.categories];
  const newCategories: Category[] = [];
  const budgetUpdates: { id: string; budget: number }[] = [];
  const catIdFor = new Map<string, string>();
  let order = Math.max(0, ...existing.categories.map((c) => c.order)) + 1;

  for (const l of sourceCategoryLabels(data, opts)) {
    // A label mostly seen on money coming in that matches a spending category (e.g. "Shopping" on a
    // return) stays with that category; the income rows themselves become refunds below.
    const target =
      opts.categoryMap[l.key] ??
      matchCategory(l.label, l.kind, allCats) ??
      (l.kind === 'income' ? matchCategory(l.label, 'expense', allCats) : null) ??
      'new';
    if (target === 'new') {
      const cat: Category = {
        id: uid(),
        name: titleCase(l.label),
        emoji: l.emoji ?? guessEmoji(l.label),
        color: nextFreeColor(allCats, l.kind),
        kind: l.kind,
        budget: l.kind === 'expense' && l.budget ? l.budget : null,
        essential: false,
        keywords: [],
        builtinKey: null,
        archived: false,
        order: order++,
      };
      allCats.push(cat);
      newCategories.push(cat);
      catIdFor.set(l.key, cat.id);
    } else {
      catIdFor.set(l.key, target);
      const c = allCats.find((x) => x.id === target);
      if (l.budget && c && c.kind === 'expense' && !c.budget) {
        // Two of your categories folding into one Ledger category ("Food" + "Coffee"): their budgets add up.
        const prev = budgetUpdates.find((b) => b.id === target);
        if (prev) prev.budget += l.budget;
        else budgetUpdates.push({ id: target, budget: l.budget });
      }
    }
  }

  const allAccounts = [...existing.accounts];
  const newAccounts: Account[] = [];
  const accIdFor = new Map<string, string>();
  let accOrder = Math.max(0, ...existing.accounts.map((a) => a.order)) + 1;
  for (const a of sourceAccountLabels(data)) {
    const target = opts.accountMap[a.key] ?? matchAccount(a.label, allAccounts) ?? 'new';
    if (target === 'new') {
      const acc: Account = { id: uid(), name: titleCase(a.label), type: guessAccountType(a.label), startingBalance: 0, order: accOrder++ };
      allAccounts.push(acc);
      newAccounts.push(acc);
      accIdFor.set(a.key, acc.id);
    } else accIdFor.set(a.key, target);
  }

  const seen = new Set(existing.txs.map((t) => dedupeKey(t)));
  const stamp = Date.now();
  const rows: PlannedRow[] = [];
  const transactions: Transaction[] = [];
  let uncategorized = 0;

  data.rows.forEach((r, i) => {
    const dir = resolveDirection(r, opts, neg);
    const accountId = (r.account && accIdFor.get(r.account.toLowerCase())) || opts.defaultAccountId;
    const account = allAccounts.find((a) => a.id === accountId);
    let status: RowStatus = 'ok';
    let type: Transaction['type'] = dir === 'out' ? 'expense' : 'income';
    let from = accountId;
    let to: string | null = null;

    if (looksLikeCardPayment(r.description)) {
      if (account?.type === 'credit' && dir === 'in') {
        // A payment showing up in the card's own history: money moved from the bank to the card.
        if (opts.payFromId && opts.payFromId !== accountId) {
          type = 'transfer';
          from = opts.payFromId;
          to = accountId;
        } else status = 'card-payment-skipped';
      } else if (dir === 'out' && opts.skipCardPayments) status = 'card-payment-skipped';
    }

    let categoryId: string | null = null;
    if (type !== 'transfer') {
      const kind: CategoryKind = type === 'income' ? 'income' : 'expense';
      let spendingLabel = false;
      if (r.category) {
        const c = allCats.find((x) => x.id === catIdFor.get(r.category!.toLowerCase()));
        // A label mapped as spending but used on an income row (or the reverse) falls back to the classifier.
        if (c && c.kind === kind) categoryId = c.id;
        spendingLabel = c?.kind === 'expense';
      }
      if (!categoryId) {
        const s = classifier.classify({ description: r.description, type: kind }, { categories: allCats, history: existing.txs })[0];
        if (s && s.confidence >= AUTO_SELECT_THRESHOLD - 0.1) categoryId = s.categoryId;
      }
      // Money back on a card, or under a spending category, is a refund.
      if (!categoryId && kind === 'income' && (spendingLabel || account?.type === 'credit'))
        categoryId = allCats.find((x) => x.builtinKey === 'refunds' && x.kind === 'income' && !x.archived)?.id ?? null;
    }

    const tx: Transaction = {
      id: uid(),
      type,
      amount: r.amount,
      date: r.date,
      description: r.description,
      categoryId,
      accountId: from,
      toAccountId: to,
      note: r.note,
      recurringId: null,
      createdAt: stamp + i,
      updatedAt: stamp + i,
    };
    if (status === 'ok' && seen.has(dedupeKey(tx))) status = 'duplicate';
    rows.push({ row: r, tx, status });
    if (status === 'ok') {
      transactions.push(tx);
      if (type !== 'transfer' && !categoryId) uncategorized++;
    }
  });

  // Only create what's actually used (or carries a budget).
  const usedCats = new Set(transactions.map((t) => t.categoryId));
  const keptCats = newCategories.filter((c) => usedCats.has(c.id) || c.budget);
  const usedAccts = new Set(transactions.flatMap((t) => [t.accountId, t.toAccountId]));
  const keptAccts = newAccounts.filter((a) => usedAccts.has(a.id));

  return {
    rows,
    newCategories: keptCats,
    newAccounts: keptAccts,
    budgetUpdates,
    transactions,
    uncategorized,
    categories: allCats,
    accounts: allAccounts,
    categoryFor: Object.fromEntries(catIdFor),
    accountFor: Object.fromEntries(accIdFor),
  };
}

/** What to ask in the chat that has your old Claude artifact, so it hands over all its data. */
export const ARTIFACT_EXPORT_PROMPT =
  'Add an “Export data” button to this artifact. When I tap it, copy ALL of my saved data to the clipboard as one JSON object: every expense and income entry (date, description, amount, category, and type or account if you store them) plus my categories and budgets. Also show the same JSON in a text box I can select, in case copying is blocked.';
