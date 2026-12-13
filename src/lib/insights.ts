// Pure analytics over transactions. No DB access here, so everything is unit-testable.

import type { Category, Recurring, Transaction } from './types';
import { addMonths, daysInMonth, monthOf, monthRange } from './dates';
import { occurrencesBetween } from './recurring';
import { fmt0 } from './money';

export function inMonth(tx: Transaction, month: string): boolean {
  return tx.date.startsWith(month);
}

export function expensesOf(txs: Transaction[]): Transaction[] {
  return txs.filter((t) => t.type === 'expense');
}

export function sum(txs: Transaction[]): number {
  let s = 0;
  for (const t of txs) s += t.amount;
  return s;
}

export function groupByMonth(txs: Transaction[]): Map<string, Transaction[]> {
  const m = new Map<string, Transaction[]>();
  for (const t of txs) {
    const k = monthOf(t.date);
    let arr = m.get(k);
    if (!arr) m.set(k, (arr = []));
    arr.push(t);
  }
  return m;
}

export interface MonthPoint {
  month: string;
  spent: number;
  income: number;
  /** Spending per category id ('uncategorized' for none). */
  byCategory: Map<string, number>;
}

export function monthlySeries(txs: Transaction[], endMonth: string, n: number): MonthPoint[] {
  const byMonth = groupByMonth(txs);
  const out: MonthPoint[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const month = addMonths(endMonth, -i);
    const list = byMonth.get(month) ?? [];
    let spent = 0;
    let income = 0;
    const cats = new Map<string, number>();
    for (const t of list) {
      if (t.type === 'expense') {
        spent += t.amount;
        const k = t.categoryId ?? 'uncategorized';
        cats.set(k, (cats.get(k) ?? 0) + t.amount);
      } else if (t.type === 'income') income += t.amount;
    }
    out.push({ month, spent, income, byCategory: cats });
  }
  return out;
}

export function byCategory(txs: Transaction[], type: 'expense' | 'income' = 'expense'): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of txs) {
    if (t.type !== type) continue;
    const k = t.categoryId ?? 'uncategorized';
    m.set(k, (m.get(k) ?? 0) + t.amount);
  }
  return m;
}

export type BudgetStatus = 'over' | 'at-risk' | 'ok' | 'no-budget';

export interface CategoryStat {
  category: Category;
  spent: number;
  budget: number | null;
  /** End-of-month estimate (equals `spent` for past months). */
  projected: number;
  /** Average monthly spend over up to 3 prior months you have data for. */
  avg: number | null;
  /** (projected - avg) / avg */
  trend: number | null;
  status: BudgetStatus;
  share: number;
}

export interface CutSuggestion {
  category: Category;
  /** Estimated monthly savings if brought back in line. */
  savings: number;
  headline: string;
  detail: string;
  severity: 'critical' | 'serious' | 'warning';
}

export interface MonthAnalysis {
  month: string;
  isCurrent: boolean;
  elapsedDays: number;
  daysInMonth: number;
  spent: number;
  income: number;
  net: number;
  savingsRate: number | null;
  projected: number;
  projectionReliable: boolean;
  totalBudget: number;
  budgetedSpent: number;
  avgSpent: number | null;
  essentialSpent: number;
  discretionarySpent: number;
  categories: CategoryStat[];
  cuts: CutSuggestion[];
  uncategorized: number;
}

interface ProjectArgs {
  variableSpent: number;
  fixedSpent: number;
  upcomingFixed: number;
  elapsed: number;
  dim: number;
  avgVariable: number | null;
}

/**
 * Month-end projection. Fixed items (posted from recurring schedules, plus ones still to come)
 * are counted exactly; variable spend is extrapolated linearly, blended toward your historical
 * average early in the month when a few days of data say little.
 */
export function projectMonth(a: ProjectArgs): number {
  const w = Math.min(1, Math.max(0, a.elapsed / a.dim));
  const linear = a.elapsed > 0 ? (a.variableSpent / a.elapsed) * a.dim : a.variableSpent;
  const base = a.avgVariable != null ? w * linear + (1 - w) * a.avgVariable : linear;
  return Math.round(a.fixedSpent + a.upcomingFixed + Math.max(a.variableSpent, base));
}

export interface AnalyzeArgs {
  txs: Transaction[];
  categories: Category[];
  recurring?: Recurring[];
  month: string;
  today: string;
}

export function analyzeMonth({ txs, categories, recurring = [], month, today }: AnalyzeArgs): MonthAnalysis {
  const curMonth = monthOf(today);
  const isCurrent = month === curMonth;
  const dim = daysInMonth(month);
  const elapsed = isCurrent ? Number(today.slice(8, 10)) : month < curMonth ? dim : 0;

  const byMonth = groupByMonth(txs);
  const monthTxs = byMonth.get(month) ?? [];

  // Prior months to average over: up to 3, but never before your first recorded month.
  let firstMonth: string | null = null;
  for (const k of byMonth.keys()) if (!firstMonth || k < firstMonth) firstMonth = k;
  const priorMonths: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const m = addMonths(month, -i);
    if (firstMonth && m >= firstMonth) priorMonths.push(m);
  }

  const catSpend = (list: Transaction[], catId: string, onlyVariable = false) => {
    let s = 0;
    for (const t of list) {
      if (t.type !== 'expense' || t.categoryId !== catId) continue;
      if (onlyVariable && t.recurringId) continue;
      s += t.amount;
    }
    return s;
  };

  const { end } = monthRange(month);
  const upcomingByCat = new Map<string, number>();
  if (isCurrent) {
    for (const r of recurring) {
      if (!r.active || r.type !== 'expense') continue;
      const n = occurrencesBetween(r, today, end).length;
      if (n) upcomingByCat.set(r.categoryId, (upcomingByCat.get(r.categoryId) ?? 0) + n * r.amount);
    }
  }

  let spent = 0;
  let income = 0;
  let uncategorized = 0;
  for (const t of monthTxs) {
    if (t.type === 'expense') {
      spent += t.amount;
      if (!t.categoryId || !categories.some((c) => c.id === t.categoryId)) uncategorized += t.amount;
    } else if (t.type === 'income') income += t.amount;
  }

  const stats: CategoryStat[] = [];
  let projectedTotal = 0;
  let totalBudget = 0;
  let budgetedSpent = 0;
  let essentialSpent = 0;
  let discretionarySpent = 0;
  let avgTotal = 0;

  for (const c of categories) {
    if (c.kind !== 'expense') continue;
    const s = catSpend(monthTxs, c.id);
    const budget = c.budget && c.budget > 0 ? c.budget : null;
    if (c.archived && s === 0) continue;

    let avg: number | null = null;
    let avgVar: number | null = null;
    if (priorMonths.length) {
      let tot = 0;
      let totVar = 0;
      for (const pm of priorMonths) {
        const list = byMonth.get(pm) ?? [];
        tot += catSpend(list, c.id);
        totVar += catSpend(list, c.id, true);
      }
      avg = Math.round(tot / priorMonths.length);
      avgVar = Math.round(totVar / priorMonths.length);
      avgTotal += avg;
    }

    let projected = s;
    if (isCurrent) {
      const variable = catSpend(monthTxs, c.id, true);
      projected = projectMonth({
        variableSpent: variable,
        fixedSpent: s - variable,
        upcomingFixed: upcomingByCat.get(c.id) ?? 0,
        elapsed,
        dim,
        avgVariable: avgVar,
      });
    }

    let status: BudgetStatus = 'no-budget';
    if (budget != null) {
      if (s > budget) status = 'over';
      else if (isCurrent && projected > budget) status = 'at-risk';
      else status = 'ok';
      totalBudget += budget;
      budgetedSpent += s;
    }

    if (c.essential) essentialSpent += s;
    else discretionarySpent += s;
    projectedTotal += projected;

    if (s === 0 && budget == null && (avg ?? 0) === 0 && projected === 0) continue;
    stats.push({
      category: c,
      spent: s,
      budget,
      projected,
      avg,
      trend: avg && avg > 0 ? (projected - avg) / avg : null,
      status,
      share: 0,
    });
  }
  projectedTotal += isCurrent && elapsed > 0 ? Math.round((uncategorized / elapsed) * dim) : uncategorized;
  discretionarySpent += uncategorized;

  for (const st of stats) st.share = spent > 0 ? st.spent / spent : 0;
  stats.sort((a, b) => b.spent - a.spent || (b.budget ?? 0) - (a.budget ?? 0));

  const analysis: MonthAnalysis = {
    month,
    isCurrent,
    elapsedDays: elapsed,
    daysInMonth: dim,
    spent,
    income,
    net: income - spent,
    savingsRate: income > 0 ? (income - spent) / income : null,
    projected: isCurrent ? Math.max(spent, projectedTotal) : spent,
    projectionReliable: !isCurrent || priorMonths.length > 0 || elapsed >= 7,
    totalBudget,
    budgetedSpent,
    avgSpent: priorMonths.length ? avgTotal : null,
    essentialSpent,
    discretionarySpent,
    categories: stats,
    cuts: [],
    uncategorized,
  };
  analysis.cuts = suggestCuts(analysis);
  return analysis;
}

/**
 * "What should I control?" Ranks discretionary categories by how much you'd save
 * by bringing them back to budget or to your own recent average.
 */
export function suggestCuts(a: MonthAnalysis): CutSuggestion[] {
  const out: CutSuggestion[] = [];
  const MIN = 1000; // $10: ignore noise
  const discretionaryTotal = a.discretionarySpent || 1;

  for (const st of a.categories) {
    const c = st.category;
    const basis = a.isCurrent ? st.projected : st.spent;
    const overBudget = st.budget != null ? Math.max(0, basis - st.budget) : 0;
    const aboveAvg = st.avg != null && st.avg > 0 ? Math.max(0, basis - st.avg) : 0;
    const trendPct = st.avg ? aboveAvg / st.avg : 0;

    if (overBudget >= MIN) {
      const already = st.spent > (st.budget ?? 0);
      out.push({
        category: c,
        savings: overBudget,
        headline: already
          ? `${c.name} is ${fmt0(st.spent - (st.budget ?? 0))} over budget`
          : `${c.name} is on pace to go ${fmt0(overBudget)} over budget`,
        detail: a.isCurrent
          ? `${fmt0(st.spent)} spent of ${fmt0(st.budget ?? 0)} with ${a.daysInMonth - a.elapsedDays} days left; projected ${fmt0(st.projected)}.`
          : `${fmt0(st.spent)} spent against a ${fmt0(st.budget ?? 0)} budget.`,
        severity: already ? 'critical' : 'serious',
      });
      continue;
    }
    if (c.essential) continue;
    if (aboveAvg >= MIN && trendPct >= 0.15) {
      out.push({
        category: c,
        savings: aboveAvg,
        headline: `${c.name} is up ${Math.round(trendPct * 100)}% vs your usual`,
        detail: `${a.isCurrent ? 'Projected' : 'Spent'} ${fmt0(basis)} vs a ${fmt0(st.avg ?? 0)} monthly average. Getting back to average saves about ${fmt0(aboveAvg)}.`,
        severity: 'warning',
      });
      continue;
    }
    // No history/budget to compare against: flag big discretionary categories.
    const shareOfWants = st.spent / discretionaryTotal;
    if (st.budget == null && st.avg == null && st.spent >= 2500 && shareOfWants >= 0.25) {
      const trim = Math.round(st.spent * 0.2);
      out.push({
        category: c,
        savings: trim,
        headline: `${c.name} is ${Math.round(shareOfWants * 100)}% of your discretionary spending`,
        detail: `Trimming it by 20% would save about ${fmt0(trim)} a month. Set a budget to track it.`,
        severity: 'warning',
      });
    }
  }
  const rank = { critical: 0, serious: 1, warning: 2 } as const;
  return out.sort((x, y) => rank[x.severity] - rank[y.severity] || y.savings - x.savings).slice(0, 6);
}

export interface MerchantStat {
  name: string;
  total: number;
  count: number;
  categoryId: string | null;
}

export function topMerchants(txs: Transaction[], n = 8): MerchantStat[] {
  const m = new Map<string, MerchantStat>();
  for (const t of txs) {
    if (t.type !== 'expense') continue;
    const key = t.description.trim().toLowerCase();
    if (!key) continue;
    let s = m.get(key);
    if (!s) m.set(key, (s = { name: t.description.trim(), total: 0, count: 0, categoryId: t.categoryId }));
    s.total += t.amount;
    s.count++;
  }
  return [...m.values()].sort((a, b) => b.total - a.total).slice(0, n);
}

/** Spend per category across several months, with monthly averages. */
export function rangeByCategory(txs: Transaction[], startMonth: string, endMonth: string) {
  const months: string[] = [];
  for (let m = startMonth; m <= endMonth; m = addMonths(m, 1)) months.push(m);
  const inRange = txs.filter((t) => {
    const k = monthOf(t.date);
    return k >= startMonth && k <= endMonth;
  });
  return { months, totals: byCategory(inRange), txs: inRange };
}
