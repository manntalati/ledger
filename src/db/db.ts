import Dexie, { type Table } from 'dexie';
import type {
  Account,
  BackupFile,
  Category,
  CreditScore,
  Recurring,
  Setting,
  Transaction,
} from '../lib/types';
import { defaultAccounts, defaultCategories } from './seed';
import { uid } from '../lib/id';
import { today as todayISO } from '../lib/dates';
import { advance, anchorOf } from '../lib/recurring';

export class LedgerDB extends Dexie {
  transactions!: Table<Transaction, string>;
  categories!: Table<Category, string>;
  accounts!: Table<Account, string>;
  recurring!: Table<Recurring, string>;
  scores!: Table<CreditScore, string>;
  settings!: Table<Setting, string>;

  constructor(name = 'ledger') {
    super(name);
    this.version(1).stores({
      transactions: 'id, date, categoryId, accountId, toAccountId, type, recurringId',
      categories: 'id, kind, order',
      accounts: 'id, type, order',
      recurring: 'id, nextDate',
      scores: 'id, date',
      settings: 'key',
    });
    this.on('populate', (tx) => {
      tx.table('categories').bulkAdd(defaultCategories());
      tx.table('accounts').bulkAdd(defaultAccounts());
    });
  }
}

export let db = new LedgerDB();

/** Tests swap in a fresh database. */
export function useDatabase(next: LedgerDB) {
  db = next;
}

// ---------- transactions ----------

export type TxDraft = Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };

export async function saveTransaction(draft: TxDraft): Promise<string> {
  const now = Date.now();
  if (draft.id) {
    const prev = await db.transactions.get(draft.id);
    const next: Transaction = { ...(prev as Transaction), ...draft, id: draft.id, updatedAt: now };
    await db.transactions.put(next);
    return draft.id;
  }
  const id = uid();
  await db.transactions.add({ ...draft, id, createdAt: now, updatedAt: now });
  return id;
}

export async function deleteTransaction(id: string) {
  await db.transactions.delete(id);
}

// ---------- categories ----------

export async function saveCategory(cat: Omit<Category, 'id' | 'order'> & { id?: string; order?: number }) {
  if (cat.id) {
    const prev = await db.categories.get(cat.id);
    await db.categories.put({ ...(prev as Category), ...cat, id: cat.id, order: cat.order ?? prev?.order ?? 0 });
    return cat.id;
  }
  const id = uid();
  const max = await db.categories.orderBy('order').last();
  await db.categories.add({ ...cat, id, order: (max?.order ?? 0) + 1 });
  return id;
}

/**
 * Deleting a category that has transactions would orphan them, so we archive instead
 * (hidden from pickers, history kept). Unused categories are removed outright.
 */
export async function removeCategory(id: string): Promise<'deleted' | 'archived'> {
  const used = await db.transactions.where('categoryId').equals(id).count();
  const usedByRecurring = (await db.recurring.toArray()).some((r) => r.categoryId === id);
  if (used || usedByRecurring) {
    await db.categories.update(id, { archived: true });
    return 'archived';
  }
  await db.categories.delete(id);
  return 'deleted';
}

/** Move every transaction from one category to another, then archive/delete the old one. */
export async function mergeCategory(fromId: string, toId: string) {
  await db.transaction('rw', db.transactions, db.categories, db.recurring, async () => {
    await db.transactions.where('categoryId').equals(fromId).modify({ categoryId: toId });
    await db.recurring.filter((r) => r.categoryId === fromId).modify({ categoryId: toId });
    await db.categories.delete(fromId);
  });
}

// ---------- accounts ----------

export async function saveAccount(acc: Omit<Account, 'id' | 'order'> & { id?: string; order?: number }) {
  if (acc.id) {
    const prev = await db.accounts.get(acc.id);
    await db.accounts.put({ ...(prev as Account), ...acc, id: acc.id, order: acc.order ?? prev?.order ?? 0 });
    return acc.id;
  }
  const id = uid();
  const max = await db.accounts.orderBy('order').last();
  await db.accounts.add({ ...acc, id, order: (max?.order ?? 0) + 1 });
  return id;
}

export async function removeAccount(id: string): Promise<'deleted' | 'archived'> {
  const used =
    (await db.transactions.where('accountId').equals(id).count()) +
    (await db.transactions.where('toAccountId').equals(id).count());
  if (used) {
    await db.accounts.update(id, { archived: true });
    return 'archived';
  }
  await db.accounts.delete(id);
  return 'deleted';
}

// ---------- recurring ----------

export async function saveRecurring(rec: Omit<Recurring, 'id'> & { id?: string }) {
  const id = rec.id ?? uid();
  await db.recurring.put({ ...rec, id, anchorDay: rec.anchorDay ?? Number(rec.nextDate.slice(8, 10)) });
  return id;
}

export async function deleteRecurring(id: string) {
  await db.recurring.delete(id);
}

/**
 * Post every recurring item that has come due (rent on the 1st, Spotify on the 14th, ...).
 * Safe to call repeatedly: each posted occurrence advances `nextDate` in the same DB transaction.
 */
export async function postDueRecurring(today = todayISO()): Promise<number> {
  let posted = 0;
  await db.transaction('rw', db.recurring, db.transactions, async () => {
    const due = await db.recurring.where('nextDate').belowOrEqual(today).toArray();
    for (const r of due) {
      if (!r.active) continue;
      let d = r.nextDate;
      const anchor = anchorOf(r);
      let guard = 0;
      while (d <= today && guard++ < 60) {
        const now = Date.now();
        await db.transactions.add({
          id: uid(),
          type: r.type,
          amount: r.amount,
          date: d,
          description: r.description,
          categoryId: r.categoryId,
          accountId: r.accountId,
          toAccountId: null,
          recurringId: r.id,
          createdAt: now,
          updatedAt: now,
        });
        posted++;
        d = advance(d, r.frequency, anchor);
      }
      await db.recurring.update(r.id, { nextDate: d });
    }
  });
  return posted;
}

// ---------- credit scores ----------

export async function saveScore(s: Omit<CreditScore, 'id'> & { id?: string }) {
  const id = s.id ?? uid();
  await db.scores.put({ ...s, id });
  return id;
}

export async function deleteScore(id: string) {
  await db.scores.delete(id);
}

// ---------- settings ----------

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key);
  return row ? (row.value as T) : fallback;
}

export async function setSetting(key: string, value: unknown) {
  await db.settings.put({ key, value });
}

// ---------- backup ----------

export async function exportBackup(): Promise<BackupFile> {
  const [transactions, categories, accounts, recurring, scores, settings] = await Promise.all([
    db.transactions.toArray(),
    db.categories.toArray(),
    db.accounts.toArray(),
    db.recurring.toArray(),
    db.scores.toArray(),
    db.settings.toArray(),
  ]);
  return {
    app: 'ledger',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: { transactions, categories, accounts, recurring, scores, settings },
  };
}

export { validateBackup } from '../lib/backup';

/** Replace everything with the backup's contents. */
export async function restoreBackup(b: BackupFile) {
  await db.transaction('rw', [db.transactions, db.categories, db.accounts, db.recurring, db.scores, db.settings], async () => {
    await Promise.all([
      db.transactions.clear(),
      db.categories.clear(),
      db.accounts.clear(),
      db.recurring.clear(),
      db.scores.clear(),
      db.settings.clear(),
    ]);
    await db.categories.bulkPut(b.data.categories);
    await db.accounts.bulkPut(b.data.accounts);
    await db.transactions.bulkPut(b.data.transactions);
    await db.recurring.bulkPut(b.data.recurring ?? []);
    await db.scores.bulkPut(b.data.scores ?? []);
    await db.settings.bulkPut(b.data.settings ?? []);
  });
}

/** Write an import plan in one go; returns an undo that takes it all back out. */
export async function applyImport(plan: {
  transactions: Transaction[];
  newCategories: Category[];
  newAccounts: Account[];
  budgetUpdates: { id: string; budget: number }[];
}): Promise<() => Promise<void>> {
  const before = new Map<string, number | null | undefined>();
  await db.transaction('rw', [db.transactions, db.categories, db.accounts], async () => {
    await db.categories.bulkAdd(plan.newCategories);
    await db.accounts.bulkAdd(plan.newAccounts);
    for (const u of plan.budgetUpdates) {
      const c = await db.categories.get(u.id);
      if (!c) continue;
      before.set(u.id, c.budget);
      await db.categories.update(u.id, { budget: u.budget });
    }
    await db.transactions.bulkAdd(plan.transactions);
  });
  return async () => {
    await db.transaction('rw', [db.transactions, db.categories, db.accounts], async () => {
      await db.transactions.bulkDelete(plan.transactions.map((t) => t.id));
      await db.categories.bulkDelete(plan.newCategories.map((c) => c.id));
      await db.accounts.bulkDelete(plan.newAccounts.map((a) => a.id));
      for (const [id, budget] of before) await db.categories.update(id, { budget: budget ?? null });
    });
  };
}

export async function wipeAll() {
  await db.delete();
  db = new LedgerDB();
  await db.open();
}
