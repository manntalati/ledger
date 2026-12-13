// Credit card math: balances, utilization, statement/due cycles, and a personalized action plan.
//
// Why utilization matters: it is ~30% of a FICO score, second only to payment history (~35%).
// Bureaus see the balance on your *statement closing date*, so paying before the statement
// closes lowers the utilization that gets reported, even if you always pay in full.

import type { Account, CreditScore, Transaction } from './types';
import { addDays, daysBetween, nextDayOfMonth, prevDayOfMonth, shortDate } from './dates';
import { fmt0, pct } from './money';

export type StatusLevel = 'good' | 'warning' | 'serious' | 'critical' | 'info';

/**
 * Balance per account.
 * Cash/checking/savings: money you have. Credit: money you owe (positive = owed).
 */
export function accountBalances(accounts: Account[], txs: Transaction[]): Map<string, number> {
  const flow = new Map<string, number>(); // asset-style flow: + money in, - money out
  const add = (id: string | null | undefined, v: number) => {
    if (!id) return;
    flow.set(id, (flow.get(id) ?? 0) + v);
  };
  for (const t of txs) {
    if (t.type === 'expense') add(t.accountId, -t.amount);
    else if (t.type === 'income') add(t.accountId, t.amount);
    else {
      add(t.accountId, -t.amount);
      add(t.toAccountId, t.amount);
    }
  }
  const out = new Map<string, number>();
  for (const a of accounts) {
    const f = flow.get(a.id) ?? 0;
    out.set(a.id, a.type === 'credit' ? a.startingBalance - f : a.startingBalance + f);
  }
  return out;
}

export interface Band {
  key: string;
  label: string;
  level: StatusLevel;
}

export function utilizationBand(u: number): Band {
  if (u < 0.1) return { key: 'excellent', label: 'Excellent', level: 'good' };
  if (u < 0.3) return { key: 'good', label: 'Good', level: 'warning' };
  if (u < 0.5) return { key: 'fair', label: 'Hurting your score', level: 'serious' };
  return { key: 'poor', label: 'High: hurting your score', level: 'critical' };
}

export function scoreBand(score: number): Band {
  if (score >= 800) return { key: 'exceptional', label: 'Exceptional', level: 'good' };
  if (score >= 740) return { key: 'very-good', label: 'Very good', level: 'good' };
  if (score >= 670) return { key: 'good', label: 'Good', level: 'warning' };
  if (score >= 580) return { key: 'fair', label: 'Fair', level: 'serious' };
  return { key: 'poor', label: 'Poor', level: 'critical' };
}

export interface CardStatus {
  account: Account;
  owed: number;
  limit: number | null;
  utilization: number | null;
  band: Band | null;
  nextStatement: string | null;
  lastStatement: string | null;
  nextDue: string | null;
  daysToStatement: number | null;
  daysToDue: number | null;
  /** Payments since the last statement closed. Null if no statement day is set. */
  paidThisCycle: number | null;
  lastPayment: { date: string; amount: number } | null;
  /** Spending charged to the card since the last statement closed. */
  cycleSpend: number;
}

export function paymentsTo(cardId: string, txs: Transaction[]): Transaction[] {
  return txs.filter(
    (t) => (t.type === 'transfer' && t.toAccountId === cardId) || (t.type === 'income' && t.accountId === cardId),
  );
}

export function cardStatus(account: Account, owed: number, txs: Transaction[], today: string): CardStatus {
  const limit = account.creditLimit && account.creditLimit > 0 ? account.creditLimit : null;
  const utilization = limit ? Math.max(0, owed) / limit : null;
  const nextStatement = account.statementDay ? nextDayOfMonth(account.statementDay, today) : null;
  // The cycle that is open right now began the day after the previous close.
  const lastStatement = account.statementDay ? prevDayOfMonth(account.statementDay, addDays(today, -1)) : null;
  const nextDue = account.dueDay ? nextDayOfMonth(account.dueDay, today) : null;

  const payments = paymentsTo(account.id, txs).sort((a, b) => (a.date < b.date ? 1 : -1));
  const lastPayment = payments[0] ? { date: payments[0].date, amount: payments[0].amount } : null;
  let paidThisCycle: number | null = null;
  let cycleSpend = 0;
  if (lastStatement) {
    paidThisCycle = 0;
    for (const p of payments) if (p.date > lastStatement && p.date <= today) paidThisCycle += p.amount;
    for (const t of txs)
      if (t.type === 'expense' && t.accountId === account.id && t.date > lastStatement && t.date <= today)
        cycleSpend += t.amount;
  }

  return {
    account,
    owed,
    limit,
    utilization,
    band: utilization != null ? utilizationBand(utilization) : null,
    nextStatement,
    lastStatement,
    nextDue,
    daysToStatement: nextStatement ? daysBetween(today, nextStatement) : null,
    daysToDue: nextDue ? daysBetween(today, nextDue) : null,
    paidThisCycle,
    lastPayment,
    cycleSpend,
  };
}

export function cardStatuses(accounts: Account[], txs: Transaction[], today: string): CardStatus[] {
  const balances = accountBalances(accounts, txs);
  return accounts
    .filter((a) => a.type === 'credit' && !a.archived)
    .map((a) => cardStatus(a, balances.get(a.id) ?? 0, txs, today));
}

export function overallUtilization(cards: CardStatus[]): { owed: number; limit: number; utilization: number | null } {
  let owed = 0;
  let limit = 0;
  for (const c of cards) {
    if (!c.limit) continue;
    owed += Math.max(0, c.owed);
    limit += c.limit;
  }
  return { owed, limit, utilization: limit > 0 ? owed / limit : null };
}

/** How much to pay so the balance is at or below `target` utilization. */
export function payToReach(owed: number, limit: number, target: number): number {
  return Math.max(0, Math.ceil(owed - target * limit));
}

export interface CreditAction {
  level: StatusLevel;
  title: string;
  detail: string;
}

export function creditActions(cards: CardStatus[], scores: CreditScore[], today: string): CreditAction[] {
  const actions: CreditAction[] = [];

  if (cards.length === 0) {
    actions.push({
      level: 'info',
      title: 'Add your credit cards',
      detail: 'Add each card with its limit, statement closing day and due day to track utilization and never miss a payment.',
    });
  }

  for (const c of cards) {
    const name = c.account.name;
    if (c.owed > 0 && c.daysToDue != null && c.daysToDue <= 7 && !(c.paidThisCycle && c.paidThisCycle > 0)) {
      actions.push({
        level: 'critical',
        title: `Pay ${name} by ${shortDate(c.nextDue!)}`,
        detail: `Due ${c.daysToDue === 0 ? 'today' : `in ${c.daysToDue} day${c.daysToDue === 1 ? '' : 's'}`}. Payment history is ~35% of your score, and one 30-day late payment can drop it 60–100 points. At minimum, pay the minimum; ideally the full statement balance.`,
      });
    }
  }

  for (const c of cards) {
    if (c.limit == null || c.utilization == null) continue;
    const name = c.account.name;
    const when = c.nextStatement ? ` before ${shortDate(c.nextStatement)} (statement closes)` : '';
    if (c.utilization >= 0.3) {
      actions.push({
        level: c.utilization >= 0.5 ? 'critical' : 'serious',
        title: `Pay ${fmt0(payToReach(c.owed, c.limit, 0.3))} on ${name}${when}`,
        detail: `It's at ${pct(c.utilization)} of its limit. That gets it under 30%; ${fmt0(payToReach(c.owed, c.limit, 0.09))} gets it under 10%, where scores do best.`,
      });
    } else if (c.utilization >= 0.1 && c.daysToStatement != null && c.daysToStatement <= 10) {
      actions.push({
        level: 'warning',
        title: `Pay ${fmt0(payToReach(c.owed, c.limit, 0.09))} on ${name}${when}`,
        detail: `Optional boost: it's at ${pct(c.utilization)}. Paying before the statement closes means a lower balance gets reported.`,
      });
    }
  }

  const overall = overallUtilization(cards);
  if (overall.utilization != null && overall.utilization >= 0.1 && overall.utilization < 0.3) {
    actions.push({
      level: 'warning',
      title: `Overall utilization is ${pct(overall.utilization)}`,
      detail: `Under 10% is ideal. Paying ${fmt0(payToReach(overall.owed, overall.limit, 0.09))} across your cards gets you there.`,
    });
  }

  const missing = cards.filter((c) => !c.limit || !c.account.statementDay || !c.account.dueDay);
  if (missing.length) {
    actions.push({
      level: 'info',
      title: `Finish setting up ${missing.map((c) => c.account.name).join(', ')}`,
      detail: 'Add the credit limit, statement closing day and due day (they are on your statement or in your card app) so utilization and reminders work.',
    });
  }

  const latest = [...scores].sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (!latest || daysBetween(latest.date, today) > 30) {
    actions.push({
      level: 'info',
      title: latest ? 'Log this month’s credit score' : 'Log your credit score',
      detail: 'Free in most card and bank apps, or Credit Karma / Experian. Checking your own score never hurts it. Logging monthly shows whether these habits are working.',
    });
  }

  if (!actions.some((a) => a.level === 'critical' || a.level === 'serious') && cards.length > 0) {
    actions.push({
      level: 'good',
      title: overall.utilization != null ? `Utilization ${pct(overall.utilization)}: nice` : 'No urgent credit tasks',
      detail: 'Keep paying statement balances in full and on time. Turn on autopay for at least the minimum as a safety net.',
    });
  }

  const rank: Record<StatusLevel, number> = { critical: 0, serious: 1, warning: 2, info: 3, good: 4 };
  return actions.sort((a, b) => rank[a.level] - rank[b.level]);
}

export const SCORE_FACTORS = [
  { name: 'Payment history', weight: 35, tip: 'Never miss a due date. Autopay the minimum as a safety net, then pay in full manually.' },
  { name: 'Amounts owed (utilization)', weight: 30, tip: 'Keep reported balances under 30% of limits (under 10% is best). Pay before the statement closes.' },
  { name: 'Length of credit history', weight: 15, tip: 'Keep your oldest card open, even if you rarely use it. Put a small subscription on it.' },
  { name: 'New credit', weight: 10, tip: 'Space out applications. Each hard inquiry dings your score a few points for about a year.' },
  { name: 'Credit mix', weight: 10, tip: 'Matters least. Never take a loan just for the mix.' },
];
