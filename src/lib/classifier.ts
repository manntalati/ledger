// Expense auto-categorization.
//
// v1 is a heuristic classifier that combines three signals, strongest first:
//   1. Your own history: if you filed "Chipotle" under Dining before, it goes there again.
//   2. Keywords you attach to a category in Settings → Categories.
//   3. A built-in merchant dictionary (merchants.ts), linked via Category.builtinKey.
//
// Everything goes through the `Classifier` interface so a smarter implementation
// (e.g. on-device sentence embeddings + nearest-neighbour over your history) can be
// dropped in later without touching the UI. See README → "Auto-categorization".

import type { Category, Transaction } from './types';
import { BUILTIN_PATTERNS, WEAK_PATTERNS } from './merchants';

export interface Suggestion {
  categoryId: string;
  /** 0..1 */
  confidence: number;
  reason: string;
  source: 'history' | 'keyword' | 'builtin';
}

export interface ClassifyInput {
  description: string;
  type: 'expense' | 'income';
  amount?: number;
}

export interface ClassifyContext {
  categories: Category[];
  history: Transaction[];
}

export interface Classifier {
  classify(input: ClassifyInput, ctx: ClassifyContext): Suggestion[];
}

/** Minimum confidence at which the UI pre-selects a category for you. */
export const AUTO_SELECT_THRESHOLD = 0.6;

const PROCESSOR_PREFIX =
  /^(sq|tst|sp|pp|paypal|pos|debit|purchase|checkcard|check card|chk card|dbt|ach|visa|mc|recurring|pmt|web|ppd|ccd|bill pay|online)\b\s*/;

/**
 * Turn a raw bank descriptor into comparable words.
 * "SQ *BLUE BOTTLE #123 OAKLAND CA" -> "blue bottle oakland ca"
 * "McDonald's F1234" -> "mcdonalds"
 */
export function normalize(desc: string): string {
  let s = desc.toLowerCase().replace(/['’`]/g, '').replace(/&/g, ' ');
  s = s.replace(/[^a-z0-9]+/g, ' ').trim();
  // Processor prefixes can stack: "pos debit sq ..."
  for (let i = 0; i < 4; i++) {
    const next = s.replace(PROCESSOR_PREFIX, '');
    if (next === s) break;
    s = next;
  }
  // Drop tokens that contain digits (store numbers, dates, reference ids) and "com"/"www" noise.
  return s
    .split(' ')
    .filter((t) => t && !/\d/.test(t) && t !== 'www' && t !== 'inc' && t !== 'llc')
    .join(' ');
}

function tokens(norm: string): string[] {
  return norm ? norm.split(' ') : [];
}

const STOP_HEADS = new Set(['the', 'a', 'an', 'and', 'of', 'at', 'in', 'to', 'for', 'my', 'payment', 'transfer']);

function heads(norm: string): { h1: string | null; h2: string | null } {
  const t = tokens(norm).filter((w) => !STOP_HEADS.has(w));
  const h1 = t[0] && t[0].length >= 3 ? t[0] : null;
  const h2 = t.length >= 2 ? `${t[0]} ${t[1]}` : null;
  return { h1, h2 };
}

interface Bucket {
  counts: Map<string, number>;
  total: number;
  sample: string;
}

interface HistoryIndex {
  exact: Map<string, Bucket>;
  h2: Map<string, Bucket>;
  h1: Map<string, Bucket>;
}

function addTo(map: Map<string, Bucket>, key: string, cat: string, sample: string) {
  let b = map.get(key);
  if (!b) {
    b = { counts: new Map(), total: 0, sample };
    map.set(key, b);
  }
  b.counts.set(cat, (b.counts.get(cat) ?? 0) + 1);
  b.total++;
}

function buildIndex(history: Transaction[], type: 'expense' | 'income'): HistoryIndex {
  const idx: HistoryIndex = { exact: new Map(), h2: new Map(), h1: new Map() };
  for (const tx of history) {
    if (tx.type !== type || !tx.categoryId) continue;
    const norm = normalize(tx.description);
    if (!norm) continue;
    addTo(idx.exact, norm, tx.categoryId, tx.description);
    const { h1, h2 } = heads(norm);
    if (h2) addTo(idx.h2, h2, tx.categoryId, tx.description);
    if (h1) addTo(idx.h1, h1, tx.categoryId, tx.description);
  }
  return idx;
}

interface CompiledPattern {
  re: RegExp;
  label: string;
  words: number;
  weak: boolean;
}

function compile(pattern: string): CompiledPattern {
  const prefix = pattern.endsWith('*');
  const raw = normalize(prefix ? pattern.slice(0, -1) : pattern);
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:^| )${escaped}${prefix ? '[a-z]*' : ''}(?= |$)`);
  return { re, label: raw, words: raw.split(' ').length, weak: WEAK_PATTERNS.has(pattern) };
}

const compiledBuiltins = new Map<string, CompiledPattern[]>();
function builtinFor(key: string): CompiledPattern[] {
  let c = compiledBuiltins.get(key);
  if (!c) {
    c = (BUILTIN_PATTERNS[key] ?? []).map(compile);
    compiledBuiltins.set(key, c);
  }
  return c;
}

export class HeuristicClassifier implements Classifier {
  private cache = new WeakMap<Transaction[], Partial<Record<'expense' | 'income', HistoryIndex>>>();

  private index(history: Transaction[], type: 'expense' | 'income'): HistoryIndex {
    let entry = this.cache.get(history);
    if (!entry) {
      entry = {};
      this.cache.set(history, entry);
    }
    if (!entry[type]) entry[type] = buildIndex(history, type);
    return entry[type]!;
  }

  classify(input: ClassifyInput, ctx: ClassifyContext): Suggestion[] {
    const norm = normalize(input.description);
    if (!norm) return [];
    const active = new Map(
      ctx.categories.filter((c) => !c.archived && c.kind === input.type).map((c) => [c.id, c]),
    );
    const best = new Map<string, Suggestion>();
    const offer = (s: Suggestion) => {
      if (!active.has(s.categoryId)) return;
      const prev = best.get(s.categoryId);
      if (!prev || s.confidence > prev.confidence) best.set(s.categoryId, s);
    };

    // 1. History
    const idx = this.index(ctx.history, input.type);
    const { h1, h2 } = heads(norm);
    const fromBucket = (b: Bucket | undefined, base: number, span: number, how: string) => {
      if (!b) return;
      for (const [cat, n] of b.counts) {
        const share = n / b.total;
        const support = Math.min(1, b.total / 3); // more history -> more trust
        const name = active.get(cat)?.name ?? 'this category';
        offer({
          categoryId: cat,
          confidence: base + span * share * (0.6 + 0.4 * support),
          reason: `You filed ${how}“${b.sample}” under ${name} ${n}×`,
          source: 'history',
        });
      }
    };
    fromBucket(idx.exact.get(norm), 0.55, 0.43, '');
    if (h2) fromBucket(idx.h2.get(h2), 0.45, 0.4, 'similar ');
    if (h1) fromBucket(idx.h1.get(h1), 0.35, 0.33, 'similar ');

    // 2. User keywords
    for (const cat of active.values()) {
      for (const kw of cat.keywords ?? []) {
        if (!kw.trim()) continue;
        const p = compile(kw.trim().endsWith('*') ? kw.trim() : kw.trim() + '*');
        if (p.label && p.re.test(norm)) {
          offer({
            categoryId: cat.id,
            confidence: 0.88,
            reason: `Matches your keyword “${kw.trim()}”`,
            source: 'keyword',
          });
        }
      }
    }

    // 3. Built-in dictionary
    for (const cat of active.values()) {
      if (!cat.builtinKey) continue;
      let top: CompiledPattern | null = null;
      for (const p of builtinFor(cat.builtinKey)) {
        if (!p.re.test(norm)) continue;
        if (!top || score(p) > score(top)) top = p;
      }
      if (top) {
        offer({
          categoryId: cat.id,
          confidence: score(top),
          reason: `Looks like ${cat.name.toLowerCase()} (“${top.label}”)`,
          source: 'builtin',
        });
      }
    }

    return [...best.values()]
      .filter((s) => s.confidence >= 0.3)
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 3);
  }
}

function score(p: CompiledPattern): number {
  return (p.weak ? 0.4 : 0.68) + Math.min(0.1, 0.04 * (p.words - 1)) + Math.min(0.02, p.label.length * 0.001);
}

/** Bank-export rows like "AUTOPAY PAYMENT - THANK YOU" are card payments, not spending. */
export function looksLikeCardPayment(desc: string): boolean {
  const n = desc.toLowerCase().replace(/[^a-z]+/g, ' ');
  return /(payment thank you|autopay|auto pay|automatic payment|online payment|mobile payment|card payment|payment received|epay|credit card payment|crd pmt|payment to)/.test(
    n,
  );
}

export const classifier: Classifier = new HeuristicClassifier();
