import { describe, expect, it } from 'vitest';
import { parseAmount, centsToInput, fmt } from '../src/lib/money';
import { addMonthsToDate, nextDayOfMonth, prevDayOfMonth, daysInMonth, addMonths } from '../src/lib/dates';
import { HeuristicClassifier, normalize, looksLikeCardPayment } from '../src/lib/classifier';
import { analyzeMonth, monthlySeries, projectMonth, topMerchants } from '../src/lib/insights';
import { accountBalances, cardStatuses, creditActions, overallUtilization, payToReach, utilizationBand } from '../src/lib/credit';
import { detectColumns, extractRows, guessPurchasesNegative, parseCSV, parseDate, toCSV } from '../src/lib/csv';
import { occurrencesThrough, monthlyEquivalent } from '../src/lib/recurring';
import { defaultCategories, defaultAccounts } from '../src/db/seed';
import type { Account, Category, Recurring, Transaction } from '../src/lib/types';

let n = 0;
function tx(p: Partial<Transaction> & Pick<Transaction, 'amount' | 'date'>): Transaction {
  return {
    id: `t${n++}`,
    type: 'expense',
    description: 'x',
    categoryId: 'cat-dining',
    accountId: 'acct-checking',
    createdAt: 0,
    updatedAt: 0,
    ...p,
  };
}

describe('money', () => {
  it('parses amounts into cents', () => {
    expect(parseAmount('12')).toBe(1200);
    expect(parseAmount('12.5')).toBe(1250);
    expect(parseAmount('$1,234.56')).toBe(123456);
    expect(parseAmount('-4.20')).toBe(-420);
    expect(parseAmount('(4.20)')).toBe(-420);
    expect(parseAmount('0.1')).toBe(10);
    expect(parseAmount('.99')).toBe(99);
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('1.2.3')).toBeNull();
  });
  it('round-trips to input strings', () => {
    expect(centsToInput(1200)).toBe('12');
    expect(centsToInput(1250)).toBe('12.50');
    expect(fmt(123456)).toBe('$1,234.56');
  });
});

describe('dates', () => {
  it('clamps month ends', () => {
    expect(addMonthsToDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsToDate('2026-02-28', 1, 31)).toBe('2026-03-31');
    expect(daysInMonth('2028-02')).toBe(29);
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });
  it('finds next/prev day of month', () => {
    expect(nextDayOfMonth(15, '2026-12-13')).toBe('2026-12-15');
    expect(nextDayOfMonth(10, '2026-12-13')).toBe('2027-01-10');
    expect(nextDayOfMonth(31, '2027-02-01')).toBe('2027-02-28');
    expect(prevDayOfMonth(15, '2026-12-13')).toBe('2026-11-15');
    expect(prevDayOfMonth(13, '2026-12-13')).toBe('2026-12-13');
  });
});

describe('classifier', () => {
  const categories: Category[] = defaultCategories();
  const c = new HeuristicClassifier();
  const top = (description: string, history: Transaction[] = [], type: 'expense' | 'income' = 'expense') =>
    c.classify({ description, type }, { categories, history })[0]?.categoryId;

  it('normalizes bank descriptors', () => {
    expect(normalize('SQ *BLUE BOTTLE #123 OAKLAND CA')).toBe('blue bottle oakland ca');
    expect(normalize("McDonald's F1234")).toBe('mcdonalds');
    expect(normalize('POS DEBIT TST* Kung Fu Tea 0042')).toBe('kung fu tea');
  });

  it('uses the built-in merchant dictionary', () => {
    expect(top('Chipotle 1234')).toBe('cat-dining');
    expect(top('UBER *TRIP HELP.UBER.COM')).toBe('cat-transport');
    expect(top('Uber Eats')).toBe('cat-dining');
    expect(top('KROGER #552')).toBe('cat-groceries');
    expect(top('Amazon Fresh')).toBe('cat-groceries');
    expect(top('AMZN Mktp US*2K4')).toBe('cat-shopping');
    expect(top('Netflix.com')).toBe('cat-subscriptions');
    expect(top('Shell Oil 57442')).toBe('cat-transport');
    expect(top('Comcast Xfinity')).toBe('cat-utilities');
    expect(top('Delta Air Lines')).toBe('cat-travel');
    expect(top('Payroll ACME Corp', [], 'income')).toBe('cat-salary');
    expect(top('zzqx unknown thing')).toBeUndefined();
  });

  it('learns from your own history and beats the dictionary', () => {
    const history = [
      tx({ amount: 900, date: '2026-11-02', description: 'Target', categoryId: 'cat-groceries' }),
      tx({ amount: 1500, date: '2026-11-09', description: 'Target', categoryId: 'cat-groceries' }),
    ];
    expect(top('TARGET', history)).toBe('cat-groceries');
    const s = c.classify({ description: 'Target', type: 'expense' }, { categories, history })[0];
    expect(s.source).toBe('history');
    expect(s.confidence).toBeGreaterThan(0.85);
  });

  it('matches user keywords', () => {
    const cats = categories.map((x) => (x.id === 'cat-education' ? { ...x, keywords: ['grainger'] } : x));
    expect(c.classify({ description: 'Grainger Library Cafe', type: 'expense' }, { categories: cats, history: [] })[0].categoryId).toBe(
      'cat-education',
    );
  });

  it('ignores archived categories', () => {
    const cats = categories.map((x) => (x.id === 'cat-dining' ? { ...x, archived: true } : x));
    const s = c.classify({ description: 'Chipotle', type: 'expense' }, { categories: cats, history: [] });
    expect(s.find((x) => x.categoryId === 'cat-dining')).toBeUndefined();
  });

  it('spots card payments in bank exports', () => {
    expect(looksLikeCardPayment('AUTOMATIC PAYMENT - THANK YOU')).toBe(true);
    expect(looksLikeCardPayment('Chipotle')).toBe(false);
  });
});

describe('insights', () => {
  const categories = defaultCategories().map((c) =>
    c.id === 'cat-dining' ? { ...c, budget: 20000 } : c.id === 'cat-groceries' ? { ...c, budget: 30000 } : c,
  );

  it('projects month-end spend, blending toward history early in the month', () => {
    // Day 10 of 30, $100 variable spent, history says $450/month variable.
    const p = projectMonth({ variableSpent: 10000, fixedSpent: 0, upcomingFixed: 0, elapsed: 10, dim: 30, avgVariable: 45000 });
    // w = 1/3: 1/3 * 30000 + 2/3 * 45000 = 40000
    expect(p).toBe(40000);
    // Fixed items count exactly.
    expect(projectMonth({ variableSpent: 0, fixedSpent: 120000, upcomingFixed: 1500, elapsed: 3, dim: 30, avgVariable: null })).toBe(121500);
    // Never below what is already spent.
    expect(projectMonth({ variableSpent: 50000, fixedSpent: 0, upcomingFixed: 0, elapsed: 29, dim: 30, avgVariable: 1000 })).toBeGreaterThanOrEqual(50000);
  });

  it('flags over-budget and trending-up categories as things to cut', () => {
    const txs: Transaction[] = [];
    for (const m of ['2026-09', '2026-10', '2026-11']) {
      txs.push(tx({ amount: 15000, date: `${m}-05`, categoryId: 'cat-dining' }));
      txs.push(tx({ amount: 5000, date: `${m}-06`, categoryId: 'cat-shopping' }));
      txs.push(tx({ amount: 25000, date: `${m}-07`, categoryId: 'cat-groceries' }));
      txs.push(tx({ type: 'income', amount: 200000, date: `${m}-01`, categoryId: 'cat-salary' }));
    }
    // December, day 13: dining already over budget, shopping way up.
    txs.push(tx({ amount: 22000, date: '2026-12-03', categoryId: 'cat-dining' }));
    txs.push(tx({ amount: 12000, date: '2026-12-08', categoryId: 'cat-shopping' }));
    txs.push(tx({ amount: 8000, date: '2026-12-09', categoryId: 'cat-groceries' }));
    txs.push(tx({ type: 'income', amount: 200000, date: '2026-12-01', categoryId: 'cat-salary' }));

    const a = analyzeMonth({ txs, categories, month: '2026-12', today: '2026-12-13' });
    expect(a.spent).toBe(42000);
    expect(a.income).toBe(200000);
    expect(a.avgSpent).toBe(45000);
    const dining = a.categories.find((s) => s.category.id === 'cat-dining')!;
    expect(dining.status).toBe('over');
    const groceries = a.categories.find((s) => s.category.id === 'cat-groceries')!;
    expect(groceries.status).toBe('ok');
    expect(a.cuts[0].category.id).toBe('cat-dining');
    expect(a.cuts[0].severity).toBe('critical');
    expect(a.cuts.some((c) => c.category.id === 'cat-shopping')).toBe(true);
    // Groceries is essential and under budget: never suggested.
    expect(a.cuts.some((c) => c.category.id === 'cat-groceries')).toBe(false);
  });

  it('builds monthly series and top merchants', () => {
    const txs = [
      tx({ amount: 1000, date: '2026-11-03', description: 'Starbucks' }),
      tx({ amount: 700, date: '2026-12-03', description: 'starbucks ' }),
      tx({ amount: 5000, date: '2026-12-04', description: 'Target', categoryId: 'cat-shopping' }),
    ];
    const s = monthlySeries(txs, '2026-12', 3);
    expect(s.map((p) => p.spent)).toEqual([0, 1000, 5700]);
    const tm = topMerchants(txs);
    expect(tm[0]).toMatchObject({ name: 'Target', total: 5000 });
    expect(tm[1]).toMatchObject({ total: 1700, count: 2 });
  });
});

describe('credit', () => {
  const card: Account = {
    id: 'card',
    name: 'Freedom',
    type: 'credit',
    startingBalance: 20000,
    creditLimit: 100000,
    statementDay: 18,
    dueDay: 15,
    order: 0,
  };
  const accounts = [...defaultAccounts(), card];

  it('computes balances for assets and cards', () => {
    const txs = [
      tx({ amount: 30000, date: '2026-12-01', accountId: 'card' }), // charge
      tx({ type: 'transfer', amount: 10000, date: '2026-12-05', accountId: 'acct-checking', toAccountId: 'card', categoryId: null }),
      tx({ type: 'income', amount: 50000, date: '2026-12-01', accountId: 'acct-checking', categoryId: 'cat-salary' }),
    ];
    const b = accountBalances(accounts, txs);
    expect(b.get('card')).toBe(40000); // 200 + 300 - 100 owed
    expect(b.get('acct-checking')).toBe(40000); // 500 - 100
  });

  it('computes utilization, bands and payoff targets', () => {
    expect(utilizationBand(0.05).key).toBe('excellent');
    expect(utilizationBand(0.35).level).toBe('serious');
    expect(payToReach(40000, 100000, 0.3)).toBe(10000);
    expect(payToReach(5000, 100000, 0.3)).toBe(0);
  });

  it('builds a prioritized action plan', () => {
    const txs = [tx({ amount: 30000, date: '2026-12-01', accountId: 'card' })];
    // Dec 10: due Dec 15 (5 days), nothing paid since the Nov 18 statement, 50% utilization.
    const cards = cardStatuses(accounts, txs, '2026-12-10');
    expect(cards[0].utilization).toBeCloseTo(0.5);
    expect(cards[0].daysToDue).toBe(5);
    expect(cards[0].lastStatement).toBe('2026-11-18');
    expect(cards[0].paidThisCycle).toBe(0);
    const actions = creditActions(cards, [], '2026-12-10');
    expect(actions[0].level).toBe('critical');
    expect(actions[0].title).toContain('Pay Freedom by Dec 15');
    expect(actions.some((a) => a.title.includes('$200') && a.title.includes('Dec 18'))).toBe(true);
    expect(overallUtilization(cards).utilization).toBeCloseTo(0.5);
  });

  it('recognizes a payment this cycle', () => {
    const txs = [
      tx({ amount: 30000, date: '2026-12-01', accountId: 'card' }),
      tx({ type: 'transfer', amount: 45000, date: '2026-12-08', accountId: 'acct-checking', toAccountId: 'card', categoryId: null }),
    ];
    const cards = cardStatuses(accounts, txs, '2026-12-10');
    expect(cards[0].paidThisCycle).toBe(45000);
    expect(cards[0].owed).toBe(5000);
    const actions = creditActions(cards, [{ id: 's', date: '2026-12-01', score: 720 }], '2026-12-10');
    expect(actions.some((a) => a.level === 'critical')).toBe(false);
    expect(actions.at(-1)!.level).toBe('good');
  });
});

describe('csv', () => {
  it('parses quoted CSV and detects bank columns', () => {
    const text = 'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\r\n' +
      '12/01/2026,12/02/2026,"CHIPOTLE, ONLINE",Food & Drink,Sale,-12.45,\r\n' +
      '12/03/2026,12/03/2026,AUTOMATIC PAYMENT - THANK YOU,,Payment,250.00,\r\n';
    const rows = parseCSV(text);
    expect(rows).toHaveLength(3);
    expect(rows[1][2]).toBe('CHIPOTLE, ONLINE');
    const map = detectColumns(rows[0])!;
    expect(map.date).toBe(0);
    expect(map.description).toBe(2);
    expect(map.amount).toBe(5);
    const raw = extractRows(rows.slice(1), map);
    expect(raw).toEqual([
      { date: '2026-12-01', description: 'CHIPOTLE, ONLINE', signed: -1245, bankCategory: 'Food & Drink' },
      { date: '2026-12-03', description: 'AUTOMATIC PAYMENT - THANK YOU', signed: 25000, bankCategory: '' },
    ]);
    expect(guessPurchasesNegative(raw)).toBe(true);
  });

  it('handles debit/credit columns and date formats', () => {
    const rows = parseCSV('Date,Description,Debit,Credit\n2026-12-01,Kroger,45.10,\n2026-12-02,Payroll,,1200.00\n');
    const map = detectColumns(rows[0])!;
    const raw = extractRows(rows.slice(1), map);
    expect(raw.map((r) => r.signed)).toEqual([-4510, 120000]);
    expect(parseDate('1/5/26')).toBe('2026-01-05');
    expect(parseDate('2026/01/05')).toBe('2026-01-05');
    expect(parseDate('garbage')).toBeNull();
  });

  it('exports CSV with escaping', () => {
    const cats = defaultCategories();
    const csv = toCSV([tx({ amount: 1245, date: '2026-12-01', description: 'Chipotle, "online"' })], cats, defaultAccounts());
    expect(csv.split('\n')[1]).toBe('2026-12-01,expense,"Chipotle, ""online""",Dining & Coffee,Checking / Debit,,-12.45,');
  });
});

describe('recurring', () => {
  const rec: Recurring = {
    id: 'r',
    description: 'Rent',
    amount: 90000,
    type: 'expense',
    categoryId: 'cat-housing',
    accountId: 'acct-checking',
    frequency: 'monthly',
    nextDate: '2026-10-31',
    anchorDay: 31,
    active: true,
  };
  it('keeps month-end anchors', () => {
    expect(occurrencesThrough(rec, '2027-01-31')).toEqual(['2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31']);
  });
  it('converts to monthly cost', () => {
    expect(monthlyEquivalent({ amount: 1000, frequency: 'weekly' })).toBe(4333);
    expect(monthlyEquivalent({ amount: 12000, frequency: 'yearly' })).toBe(1000);
  });
});
