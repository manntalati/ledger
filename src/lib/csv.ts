// CSV import (bank / card exports) and export.

import type { Account, Category, Transaction } from './types';
import { parseAmount, centsToInput } from './money';

/** RFC 4180-ish parser: quoted fields, escaped quotes, commas/newlines inside quotes, CRLF. */
export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^﻿/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export interface ColumnMap {
  date: number;
  description: number;
  amount: number | null;
  debit: number | null;
  credit: number | null;
  category: number | null;
}

export function detectColumns(header: string[]): ColumnMap | null {
  const h = header.map((x) => x.trim().toLowerCase());
  const find = (...res: RegExp[]) => {
    for (const re of res) {
      const i = h.findIndex((x) => re.test(x));
      if (i >= 0) return i;
    }
    return -1;
  };
  const date = find(/^(transaction |trans\.? |posting |post )?date$/, /date/);
  const description = find(/^description$/, /description/, /merchant/, /payee/, /^name$/, /memo/, /details/);
  const amount = find(/^amount$/, /amount/);
  const debit = find(/^debit/, /withdrawal/, /money out/);
  const credit = find(/^credit$/, /^credit /, /deposit/, /money in/);
  const category = find(/^category$/);
  if (date < 0 || description < 0 || (amount < 0 && debit < 0)) return null;
  return {
    date,
    description,
    amount: amount >= 0 ? amount : null,
    debit: debit >= 0 ? debit : null,
    credit: credit >= 0 && credit !== amount ? credit : null,
    category: category >= 0 ? category : null,
  };
}

/** Accepts 2026-12-01, 12/01/2026, 12/1/26, 12-01-2026, 2026/12/01. Returns null if unparseable. */
export function parseDate(s: string): string | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return iso(y, +m[1], +m[2]);
  }
  return null;
}

function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export interface RawRow {
  date: string;
  description: string;
  /** Signed cents exactly as the file shows it (debit/credit columns folded into one: debit negative). */
  signed: number;
  bankCategory?: string;
}

export function extractRows(rows: string[][], map: ColumnMap): RawRow[] {
  const out: RawRow[] = [];
  for (const r of rows) {
    const date = parseDate(r[map.date] ?? '');
    const description = (r[map.description] ?? '').trim();
    if (!date || !description) continue;
    let signed: number | null = null;
    if (map.amount != null) signed = parseAmount(r[map.amount] ?? '');
    if (signed == null && (map.debit != null || map.credit != null)) {
      const d = map.debit != null ? parseAmount(r[map.debit] ?? '') : null;
      const c = map.credit != null ? parseAmount(r[map.credit] ?? '') : null;
      if (d) signed = -Math.abs(d);
      else if (c) signed = Math.abs(c);
    }
    if (signed == null || signed === 0) continue;
    out.push({ date, description, signed, bankCategory: map.category != null ? r[map.category]?.trim() : undefined });
  }
  return out;
}

/** Most banks export spending as negative numbers; some card issuers (e.g. Discover) as positive. */
export function guessPurchasesNegative(rows: RawRow[]): boolean {
  let neg = 0;
  for (const r of rows) if (r.signed < 0) neg++;
  return neg >= rows.length / 2;
}

export function dedupeKey(t: Pick<Transaction, 'date' | 'amount' | 'description' | 'accountId'>): string {
  return `${t.accountId}|${t.date}|${t.amount}|${t.description.trim().toLowerCase().replace(/\s+/g, ' ')}`;
}

function esc(v: string): string {
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCSV(txs: Transaction[], categories: Category[], accounts: Account[]): string {
  const cat = new Map(categories.map((c) => [c.id, c.name]));
  const acc = new Map(accounts.map((a) => [a.id, a.name]));
  const lines = ['Date,Type,Description,Category,Account,To Account,Amount,Note'];
  const sorted = [...txs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const t of sorted) {
    const signed = t.type === 'expense' ? -t.amount : t.amount;
    lines.push(
      [
        t.date,
        t.type,
        esc(t.description),
        esc(t.categoryId ? cat.get(t.categoryId) ?? '' : ''),
        esc(acc.get(t.accountId) ?? ''),
        esc(t.toAccountId ? acc.get(t.toAccountId) ?? '' : ''),
        (signed < 0 ? '-' : '') + centsToInput(Math.abs(signed)),
        esc(t.note ?? ''),
      ].join(','),
    );
  }
  return lines.join('\n') + '\n';
}
