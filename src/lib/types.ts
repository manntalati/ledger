// All money values are stored as integer cents to avoid floating point drift.
// All dates are local calendar dates as 'YYYY-MM-DD' strings.

export type TxType = 'expense' | 'income' | 'transfer';

export interface Transaction {
  id: string;
  type: TxType;
  /** Integer cents, always positive. Direction comes from `type`. */
  amount: number;
  date: string;
  /** Merchant / payee / short label, e.g. "Chipotle" */
  description: string;
  /** Category for expenses and income. Null for transfers. */
  categoryId: string | null;
  /** Account the money left (expense, transfer) or arrived in (income). */
  accountId: string;
  /** Transfers only: destination account. A transfer into a credit card is a card payment. */
  toAccountId?: string | null;
  note?: string;
  recurringId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type CategoryKind = 'expense' | 'income';

/**
 * Categorical color slot, rendered through CSS variables so light and dark mode each get a tuned
 * pastel step. Slots 1-8 are the validated core set (distinct for color-blind readers too); 9-16
 * extend it so every default category gets its own color.
 */
export type ColorSlot =
  | 'c1' | 'c2' | 'c3' | 'c4' | 'c5' | 'c6' | 'c7' | 'c8'
  | 'c9' | 'c10' | 'c11' | 'c12' | 'c13' | 'c14' | 'c15' | 'c16';
export const COLOR_SLOTS: ColorSlot[] = [
  'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10', 'c11', 'c12', 'c13', 'c14', 'c15', 'c16',
];

/** First color not used by another active category of the same kind (least-used if all are taken). */
export function nextFreeColor(categories: { color: ColorSlot; kind: CategoryKind; archived?: boolean }[], kind: CategoryKind): ColorSlot {
  const counts = new Map<ColorSlot, number>(COLOR_SLOTS.map((c) => [c, 0]));
  for (const c of categories) if (c.kind === kind && !c.archived) counts.set(c.color, (counts.get(c.color) ?? 0) + 1);
  let best: ColorSlot = COLOR_SLOTS[0];
  for (const slot of COLOR_SLOTS) if ((counts.get(slot) ?? 0) < (counts.get(best) ?? 0)) best = slot;
  return best;
}

export interface Category {
  id: string;
  name: string;
  emoji: string;
  color: ColorSlot;
  kind: CategoryKind;
  /** Monthly budget in cents. Null/undefined = no budget. */
  budget?: number | null;
  /** Needs (rent, groceries) vs wants (dining, shopping). Wants are where cuts are suggested. */
  essential?: boolean;
  /** Extra words that should auto-classify into this category, e.g. ["chipotle", "panda"] */
  keywords?: string[];
  /** Links a category to the built-in merchant dictionary (see merchants.ts). */
  builtinKey?: string | null;
  archived?: boolean;
  order: number;
}

export type AccountType = 'cash' | 'checking' | 'savings' | 'credit';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  /**
   * Cents. For cash/checking/savings: the balance you started tracking with.
   * For credit cards: what you owed when you started tracking (positive = owed).
   */
  startingBalance: number;
  creditLimit?: number | null;
  /** Day of month the statement closes (this balance is what gets reported to bureaus). */
  statementDay?: number | null;
  /** Day of month the payment is due. */
  dueDay?: number | null;
  apr?: number | null;
  archived?: boolean;
  order: number;
}

export type Frequency = 'weekly' | 'biweekly' | 'monthly' | 'yearly';

export interface Recurring {
  id: string;
  description: string;
  amount: number;
  type: 'expense' | 'income';
  categoryId: string;
  accountId: string;
  frequency: Frequency;
  /** Next date this should post. */
  nextDate: string;
  /** Day-of-month the schedule is anchored to (monthly/yearly), so the 31st survives short months. */
  anchorDay?: number;
  active: boolean;
}

export interface CreditScore {
  id: string;
  date: string;
  score: number;
  source?: string;
  note?: string;
}

export interface Setting {
  key: string;
  value: unknown;
}

export interface BackupFile {
  app: 'ledger';
  version: 1;
  exportedAt: string;
  data: {
    transactions: Transaction[];
    categories: Category[];
    accounts: Account[];
    recurring: Recurring[];
    scores: CreditScore[];
    settings: Setting[];
  };
}
