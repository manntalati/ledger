import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  LedgerDB,
  useDatabase,
  db,
  saveTransaction,
  postDueRecurring,
  saveRecurring,
  removeCategory,
  exportBackup,
  restoreBackup,
  validateBackup,
  mergeCategory,
} from '../src/db/db';

let i = 0;
beforeEach(async () => {
  const fresh = new LedgerDB(`test-${i++}`);
  useDatabase(fresh);
  await fresh.open();
});

describe('database', () => {
  it('seeds default categories and accounts on first open', async () => {
    expect(await db.categories.count()).toBe(20);
    expect((await db.accounts.toArray()).map((a) => a.id).sort()).toEqual(['acct-cash', 'acct-checking']);
  });

  it('saves and edits transactions', async () => {
    const id = await saveTransaction({
      type: 'expense',
      amount: 1299,
      date: '2026-12-10',
      description: 'Chipotle',
      categoryId: 'cat-dining',
      accountId: 'acct-checking',
    });
    await saveTransaction({ id, type: 'expense', amount: 1399, date: '2026-12-10', description: 'Chipotle', categoryId: 'cat-dining', accountId: 'acct-checking' });
    const t = await db.transactions.get(id);
    expect(t?.amount).toBe(1399);
    expect(t?.createdAt).toBeLessThanOrEqual(t!.updatedAt);
  });

  it('posts recurring items exactly once', async () => {
    await saveRecurring({
      description: 'Spotify',
      amount: 1199,
      type: 'expense',
      categoryId: 'cat-subscriptions',
      accountId: 'acct-checking',
      frequency: 'monthly',
      nextDate: '2026-10-14',
      active: true,
    });
    // Oct 14 and Nov 14 are due; Dec 14 is tomorrow.
    expect(await postDueRecurring('2026-12-13')).toBe(2);
    expect(await postDueRecurring('2026-12-13')).toBe(0);
    expect((await db.recurring.toArray())[0].nextDate).toBe('2026-12-14');
    expect(await postDueRecurring('2026-12-14')).toBe(1);
    expect((await db.recurring.toArray())[0].nextDate).toBe('2027-01-14');
    expect(await db.transactions.count()).toBe(3);
  });

  it('archives used categories instead of orphaning transactions', async () => {
    await saveTransaction({ type: 'expense', amount: 100, date: '2026-12-01', description: 'x', categoryId: 'cat-gifts', accountId: 'acct-cash' });
    expect(await removeCategory('cat-gifts')).toBe('archived');
    expect(await removeCategory('cat-travel')).toBe('deleted');
    expect((await db.categories.get('cat-gifts'))?.archived).toBe(true);
  });

  it('merges categories', async () => {
    await saveTransaction({ type: 'expense', amount: 100, date: '2026-12-01', description: 'x', categoryId: 'cat-personal', accountId: 'acct-cash' });
    await mergeCategory('cat-personal', 'cat-shopping');
    expect(await db.transactions.where('categoryId').equals('cat-shopping').count()).toBe(1);
    expect(await db.categories.get('cat-personal')).toBeUndefined();
  });

  it('round-trips a backup', async () => {
    await saveTransaction({ type: 'expense', amount: 500, date: '2026-12-01', description: 'Coffee', categoryId: 'cat-dining', accountId: 'acct-cash' });
    const backup = JSON.parse(JSON.stringify(await exportBackup()));
    expect(validateBackup(backup)).toBe(true);
    expect(validateBackup({ app: 'other' })).toBe(false);
    await db.transactions.clear();
    await restoreBackup(backup);
    expect(await db.transactions.count()).toBe(1);
    expect(await db.categories.count()).toBe(20);
  });
});
