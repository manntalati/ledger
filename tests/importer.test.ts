import { describe, expect, it } from 'vitest';
import {
  buildImportPlan,
  guessNegativeIsExpense,
  matchCategory,
  parseFlexibleDate,
  parseImport,
  sourceCategoryLabels,
  type ImportOptions,
  type ParsedImport,
} from '../src/lib/importer';
import { defaultAccounts, defaultCategories } from '../src/db/seed';
import type { Account, Transaction } from '../src/lib/types';

const NOW = new Date(2026, 11, 13, 12);

function rows(text: string): ParsedImport {
  const r = parseImport(text, NOW);
  if (r.kind !== 'rows') throw new Error(`expected rows, got ${r.kind}: ${r.kind === 'error' ? r.message : ''}`);
  return r.data;
}

const baseOpts: ImportOptions = {
  negativeIsExpense: true,
  untypedAs: 'out',
  categoryMap: {},
  accountMap: {},
  defaultAccountId: 'acct-checking',
  payFromId: 'acct-checking',
  skipCardPayments: true,
};

function plan(data: ParsedImport, opts: Partial<ImportOptions> = {}, extra: { txs?: Transaction[]; accounts?: Account[] } = {}) {
  return buildImportPlan(
    data,
    { ...baseOpts, negativeIsExpense: guessNegativeIsExpense(data), ...opts },
    { txs: extra.txs ?? [], categories: defaultCategories(), accounts: extra.accounts ?? defaultAccounts() },
  );
}

describe('dates', () => {
  it('reads every common format', () => {
    expect(parseFlexibleDate('2026-12-05', NOW)).toBe('2026-12-05');
    expect(parseFlexibleDate('2026-12-05T09:30:00', NOW)).toBe('2026-12-05');
    expect(parseFlexibleDate('2026-12-05 09:30', NOW)).toBe('2026-12-05');
    expect(parseFlexibleDate('12/5/2026', NOW)).toBe('2026-12-05');
    expect(parseFlexibleDate('25/11/2026', NOW)).toBe('2026-11-25');
    expect(parseFlexibleDate('1/5/26', NOW)).toBe('2026-01-05');
    expect(parseFlexibleDate('2026/01/05', NOW)).toBe('2026-01-05');
    expect(parseFlexibleDate('Dec 2, 2026', NOW)).toBe('2026-12-02');
    expect(parseFlexibleDate('December 2nd', NOW)).toBe('2026-12-02');
    expect(parseFlexibleDate('Dec 28', NOW)).toBe('2025-12-28'); // later than today -> last year
    expect(parseFlexibleDate('3 Nov 2026', NOW)).toBe('2026-11-03');
    expect(parseFlexibleDate('Thu Dec 10 2026', NOW)).toBe('2026-12-10');
    expect(parseFlexibleDate('12/5', NOW)).toBe('2026-12-05');
    expect(parseFlexibleDate(new Date(2026, 10, 3, 15).getTime(), NOW)).toBe('2026-11-03');
    expect(parseFlexibleDate(Math.floor(new Date(2026, 10, 3, 15).getTime() / 1000), NOW)).toBe('2026-11-03');
    expect(parseFlexibleDate('garbage', NOW)).toBeNull();
    expect(parseFlexibleDate('', NOW)).toBeNull();
  });
});

describe('artifact JSON exports', () => {
  it('reads {expenses, categories} with category ids, budgets and $ strings', () => {
    const data = rows(
      JSON.stringify({
        expenses: [
          { id: 1, date: '2026-12-01', description: 'Chipotle', amount: '$12.50', categoryId: 'food' },
          { id: 2, date: '2026-12-02', description: 'Uber to airport', amount: 31.2, categoryId: 'transport' },
          { id: 3, date: '2026-12-03', description: 'Cat food', amount: 18, categoryId: 'pets' },
          { id: 4, date: '2026-12-04', description: 'Paycheck', amount: 1500, categoryId: 'income', type: 'income' },
        ],
        categories: [
          { id: 'food', name: 'Food', budget: 300, color: '#f00' },
          { id: 'transport', name: 'Transportation', budget: 120 },
          { id: 'pets', name: 'Pets', budget: 50, emoji: '🐶' },
          { id: 'income', name: 'Income' },
        ],
      }),
    );
    expect(data.rows).toHaveLength(4);
    expect(data.rows[0]).toMatchObject({ date: '2026-12-01', description: 'Chipotle', amount: 1250, category: 'Food' });
    expect(data.rows[3].direction).toBe('in');

    const p = plan(data);
    expect(p.transactions).toHaveLength(4);
    const byDesc = Object.fromEntries(p.transactions.map((t) => [t.description, t]));
    expect(byDesc['Chipotle'].categoryId).toBe('cat-dining');
    expect(byDesc['Uber to airport'].categoryId).toBe('cat-transport');
    expect(byDesc['Paycheck']).toMatchObject({ type: 'income', categoryId: 'cat-salary', amount: 150000 });
    // "Pets" has no Ledger equivalent, so it becomes a new category with its own color and budget.
    expect(p.newCategories).toHaveLength(1);
    expect(p.newCategories[0]).toMatchObject({ name: 'Pets', emoji: '🐶', budget: 5000, kind: 'expense' });
    expect(defaultCategories().filter((c) => c.kind === 'expense').map((c) => c.color)).not.toContain(p.newCategories[0].color);
    expect(byDesc['Cat food'].categoryId).toBe(p.newCategories[0].id);
    // Budgets land on the matched categories.
    expect(p.budgetUpdates).toEqual(
      expect.arrayContaining([
        { id: 'cat-dining', budget: 30000 },
        { id: 'cat-transport', budget: 12000 },
      ]),
    );
  });

  it('reads a key/value storage dump with JSON-encoded string values', () => {
    const dump = {
      'ledger-transactions': JSON.stringify([
        { name: 'Trader Joes', cost: 54.1, category: 'groceries', createdAt: '2026-11-20T18:00:00' },
        { name: 'Netflix', cost: 15.49, category: 'subscriptions', createdAt: '2026-11-21T18:00:00' },
      ]),
      'ledger-budget': '2000',
      'ledger-settings': JSON.stringify({ theme: 'dark' }),
    };
    const data = rows(JSON.stringify(dump));
    expect(data.rows.map((r) => r.description)).toEqual(['Trader Joes', 'Netflix']);
    const p = plan(data);
    expect(p.transactions.map((t) => t.categoryId)).toEqual(['cat-groceries', 'cat-subscriptions']);
    expect(p.transactions[0].amount).toBe(5410);
  });

  it('reads a double-encoded string, epoch timestamps and amountCents', () => {
    const inner = JSON.stringify([
      { title: 'Starbucks', amountCents: 675, ts: new Date(2026, 11, 8, 9).getTime() },
      { title: 'Rent', amountCents: 95000, ts: new Date(2026, 11, 1, 9).getTime(), category: 'Rent' },
    ]);
    const data = rows(JSON.stringify(inner));
    expect(data.rows).toEqual([
      expect.objectContaining({ date: '2026-12-01', amount: 95000, description: 'Rent' }),
      expect.objectContaining({ date: '2026-12-08', amount: 675, description: 'Starbucks' }),
    ]);
    const p = plan(data);
    expect(p.transactions.find((t) => t.description === 'Rent')!.categoryId).toBe('cat-housing');
    expect(p.transactions.find((t) => t.description === 'Starbucks')!.categoryId).toBe('cat-dining'); // classifier fallback
  });

  it('merges separate expense and income lists and month buckets', () => {
    const data = rows(
      JSON.stringify({
        months: {
          '2026-11': { expenses: [{ date: 'Nov 3, 2026', item: 'Shell gas', amount: 40 }] },
          '2026-12': { expenses: [{ date: 'Dec 3, 2026', item: 'Shell gas', amount: 42 }] },
        },
        income: [{ date: '2026-12-01', source: 'Campus job', amount: 600 }],
      }),
    );
    expect(data.rows).toHaveLength(3);
    const p = plan(data);
    expect(p.transactions.filter((t) => t.type === 'expense')).toHaveLength(2);
    const inc = p.transactions.find((t) => t.type === 'income')!;
    expect(inc.amount).toBe(60000);
  });

  it('reads id-keyed maps and budget maps', () => {
    const data = rows(
      JSON.stringify({
        entries: {
          a1: { when: '12/02/2026', what: 'Target', price: 23.99, tag: 'Shopping' },
          a2: { when: '12/04/2026', what: 'AMC', price: 14, tag: 'Fun' },
        },
        budgets: { Shopping: 150, Fun: '$80' },
      }),
    );
    expect(data.categories).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Shopping', budget: 15000 }),
        expect.objectContaining({ name: 'Fun', budget: 8000 }),
      ]),
    );
    const p = plan(data);
    expect(p.transactions.map((t) => t.categoryId).sort()).toEqual(['cat-entertainment', 'cat-shopping']);
    expect(p.budgetUpdates).toEqual(
      expect.arrayContaining([
        { id: 'cat-shopping', budget: 15000 },
        { id: 'cat-entertainment', budget: 8000 },
      ]),
    );
  });

  it('uses type as the category when it is not a direction, and income labels as income', () => {
    const data = rows(
      JSON.stringify([
        { date: '2026-12-01', amount: 9.5, note: 'Lunch', type: 'Food' },
        { date: '2026-12-05', amount: 200, note: 'Venmo from mom', category: 'Allowance' },
      ]),
    );
    expect(data.rows[0]).toMatchObject({ description: 'Lunch', category: 'Food', direction: 'unknown' });
    const p = plan(data);
    expect(p.transactions[0]).toMatchObject({ type: 'expense', categoryId: 'cat-dining' });
    expect(p.transactions[1]).toMatchObject({ type: 'income', categoryId: 'cat-support' });
  });

  it('creates accounts named in the data and guesses their type', () => {
    const data = rows(
      JSON.stringify([
        { date: '2026-12-01', amount: 20, description: 'Chipotle', paymentMethod: 'Chase Freedom' },
        { date: '2026-12-02', amount: 5, description: 'Coffee', paymentMethod: 'Cash' },
        { date: '2026-12-03', amount: 7, description: 'Bus', paymentMethod: 'Debit' },
      ]),
    );
    const p = plan(data);
    expect(p.newAccounts).toEqual([expect.objectContaining({ name: 'Chase Freedom', type: 'credit' })]);
    expect(p.transactions[0].accountId).toBe(p.newAccounts[0].id);
    expect(p.transactions[1].accountId).toBe('acct-cash');
    expect(p.transactions[2].accountId).toBe('acct-checking');
  });

  it('recognizes a Ledger backup', () => {
    const r = parseImport(JSON.stringify({ app: 'ledger', version: 1, exportedAt: '', data: { transactions: [], categories: [], accounts: [], recurring: [], scores: [], settings: [] } }));
    expect(r.kind).toBe('backup');
  });

  it('explains what is missing', () => {
    const r = parseImport(JSON.stringify({ theme: 'dark', name: 'me' }));
    expect(r.kind).toBe('error');
    expect(parseImport('   ').kind).toBe('error');
    expect(parseImport('just some words\nno table here').kind).toBe('error');
  });
});

describe('bank and spreadsheet CSV', () => {
  const chase =
    'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\r\n' +
    '12/01/2026,12/02/2026,"CHIPOTLE 1234, ONLINE",Food & Drink,Sale,-12.45,\r\n' +
    '12/02/2026,12/03/2026,SHELL OIL 5744,Gas,Sale,-38.00,\r\n' +
    '12/03/2026,12/03/2026,AUTOMATIC PAYMENT - THANK YOU,,Payment,250.00,\r\n' +
    '12/04/2026,12/05/2026,AMAZON MKTPL RETURN,Shopping,Return,15.99,\r\n';
  const card: Account = { id: 'acct-card', name: 'Freedom', type: 'credit', startingBalance: 0, creditLimit: 100000, order: 2 };

  it('maps a card export: purchases, a payment and a return', () => {
    const data = rows(chase);
    expect(data.rows).toHaveLength(4);
    expect(data.rows.map((r) => r.direction)).toEqual(['out', 'out', 'unknown', 'in']);
    expect(data.rows[2].category).toBeUndefined(); // "Payment" type is not a category
    const p = plan(data, { defaultAccountId: 'acct-card' }, { accounts: [...defaultAccounts(), card] });
    const [chip, shell, pay, ret] = p.rows.map((r) => r.tx);
    expect(chip).toMatchObject({ type: 'expense', amount: 1245, accountId: 'acct-card', categoryId: 'cat-dining' });
    expect(shell.categoryId).toBe('cat-transport');
    expect(pay).toMatchObject({ type: 'transfer', accountId: 'acct-checking', toAccountId: 'acct-card', categoryId: null });
    expect(ret).toMatchObject({ type: 'income', categoryId: 'cat-refunds' });
    expect(p.newCategories).toEqual([]);
  });

  it('skips duplicates on re-import', () => {
    const data = rows(chase);
    const accounts = [...defaultAccounts(), card];
    const first = plan(data, { defaultAccountId: 'acct-card' }, { accounts });
    const again = plan(data, { defaultAccountId: 'acct-card' }, { accounts, txs: first.transactions });
    expect(again.transactions).toHaveLength(0);
    expect(again.rows.every((r) => r.status === 'duplicate')).toBe(true);
  });

  it('handles debit/credit columns and skips card payments from checking', () => {
    const data = rows('Date,Description,Debit,Credit\n2026-12-01,Kroger,45.10,\n2026-12-02,Payroll ACME,,1200.00\n2026-12-03,CHASE CREDIT CRD EPAY,250,\n');
    const p = plan(data);
    expect(p.rows.map((r) => r.status)).toEqual(['ok', 'ok', 'card-payment-skipped']);
    expect(p.transactions.map((t) => [t.type, t.amount])).toEqual([
      ['expense', 4510],
      ['income', 120000],
    ]);
  });

  it('uses the majority sign when purchases are positive', () => {
    const data = rows('Date,Description,Amount\n2026-12-01,Uber Eats,23.10\n2026-12-02,Target,40\n2026-12-03,Online payment received,-63.10\n');
    expect(guessNegativeIsExpense(data)).toBe(false);
    const p = plan(data, { defaultAccountId: 'acct-card', payFromId: '' }, { accounts: [...defaultAccounts(), card] });
    expect(p.rows.map((r) => r.status)).toEqual(['ok', 'ok', 'card-payment-skipped']);
    expect(p.transactions.every((t) => t.type === 'expense')).toBe(true);
  });

  it('reads tab-separated and semicolon tables with a preamble', () => {
    const tsv = 'My spending\n\nDate\tItem\tCategory\tAmount\n12/1/2026\tChipotle\tFood\t$12.00\n12/2/2026\tGas\tCar\t$30.00\n';
    const data = rows(tsv);
    expect(data.rows.map((r) => [r.description, r.category, r.amount])).toEqual([
      ['Chipotle', 'Food', 1200],
      ['Gas', 'Car', 3000],
    ]);
    const semi = rows('Date;Description;Amount\n01.12.2026;Rewe;-1.012,50\n');
    expect(semi.rows[0]).toMatchObject({ date: '2026-12-01', amount: 101250, negative: true });
  });
});

describe('category matching', () => {
  const cats = defaultCategories();
  it('maps common names and synonyms', () => {
    const m = (l: string, k: 'expense' | 'income' = 'expense') => matchCategory(l, k, cats);
    expect(m('Food & Drink')).toBe('cat-dining');
    expect(m('Restaurants')).toBe('cat-dining');
    expect(m('groceries')).toBe('cat-groceries');
    expect(m('Bills & Utilities')).toBe('cat-utilities');
    expect(m('Automotive')).toBe('cat-transport');
    expect(m('Rent')).toBe('cat-housing');
    expect(m('Misc')).toBe('cat-other');
    expect(m('Health & Wellness')).toBe('cat-health');
    expect(m('Salary', 'income')).toBe('cat-salary');
    expect(m('Refund', 'income')).toBe('cat-refunds');
    expect(m('Pets')).toBeNull();
  });

  it('lists source labels by total with their kind', () => {
    const data = rows(
      JSON.stringify([
        { date: '2026-12-01', amount: 5, category: 'Coffee' },
        { date: '2026-12-02', amount: 50, category: 'Coffee' },
        { date: '2026-12-02', amount: 900, category: 'Salary', type: 'income' },
      ]),
    );
    const labels = sourceCategoryLabels(data, baseOpts);
    expect(labels.map((l) => [l.label, l.kind, l.count])).toEqual([
      ['Salary', 'income', 1],
      ['Coffee', 'expense', 2],
    ]);
  });
});

describe('budgets', () => {
  it('adds up budgets of categories that fold into one', () => {
    const data = rows(
      JSON.stringify({
        expenses: [
          { date: '2026-12-01', amount: 9, description: 'Chipotle', category: 'Food' },
          { date: '2026-12-02', amount: 5, description: 'Starbucks', category: 'Coffee' },
        ],
        budgets: { Food: 300, Coffee: 40 },
      }),
    );
    const p = plan(data);
    expect(p.budgetUpdates).toEqual([{ id: 'cat-dining', budget: 34000 }]);
  });
});
