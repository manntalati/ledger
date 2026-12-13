// CSV parsing (for imports) and export.

import type { Account, Category, Transaction } from './types';
import { centsToInput } from './money';

/** Guess the delimiter from the first lines: tab (pasted tables), semicolon (EU exports) or comma. */
export function detectDelimiter(text: string): ',' | '\t' | ';' {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 10);
  // The most of a delimiter on any one line (a title line above the table has none).
  const count = (ch: string) => Math.max(0, ...lines.map((l) => l.split(ch).length - 1));
  const tabs = count('\t');
  const semis = count(';');
  const commas = count(',');
  if (tabs > 0 && tabs >= commas) return '\t';
  if (semis > commas) return ';';
  return ',';
}

/** RFC 4180-ish parser: quoted fields, escaped quotes, delimiters/newlines inside quotes, CRLF. */
export function parseCSV(text: string, delimiter: string = detectDelimiter(text)): string[][] {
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
    } else if (ch === '"' && field === '') inQuotes = true;
    else if (ch === delimiter) {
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
