import type { Account, Category } from '../lib/types';

type SeedCategory = Omit<Category, 'order'>;

// Every default expense category gets its own pastel. The usually-largest ones get the
// validated core slots (c1-c8) so the home screen share bar stays easy to tell apart.
export const DEFAULT_EXPENSE_CATEGORIES: SeedCategory[] = [
  { id: 'cat-housing', name: 'Rent & Housing', emoji: '🏠', color: 'c1', kind: 'expense', essential: true, builtinKey: 'housing' },
  { id: 'cat-groceries', name: 'Groceries', emoji: '🛒', color: 'c6', kind: 'expense', essential: true, builtinKey: 'groceries' },
  { id: 'cat-dining', name: 'Dining & Coffee', emoji: '🍔', color: 'c2', kind: 'expense', essential: false, builtinKey: 'dining' },
  { id: 'cat-transport', name: 'Transport & Gas', emoji: '🚗', color: 'c3', kind: 'expense', essential: true, builtinKey: 'transport' },
  { id: 'cat-shopping', name: 'Shopping', emoji: '🛍️', color: 'c4', kind: 'expense', essential: false, builtinKey: 'shopping' },
  { id: 'cat-entertainment', name: 'Fun & Going Out', emoji: '🎉', color: 'c5', kind: 'expense', essential: false, builtinKey: 'entertainment' },
  { id: 'cat-subscriptions', name: 'Subscriptions', emoji: '📺', color: 'c7', kind: 'expense', essential: false, builtinKey: 'subscriptions' },
  { id: 'cat-utilities', name: 'Bills & Phone', emoji: '💡', color: 'c8', kind: 'expense', essential: true, builtinKey: 'utilities' },
  { id: 'cat-health', name: 'Health & Fitness', emoji: '🩺', color: 'c10', kind: 'expense', essential: true, builtinKey: 'health' },
  { id: 'cat-travel', name: 'Travel', emoji: '✈️', color: 'c13', kind: 'expense', essential: false, builtinKey: 'travel' },
  { id: 'cat-education', name: 'School & Books', emoji: '📚', color: 'c11', kind: 'expense', essential: true, builtinKey: 'education' },
  { id: 'cat-personal', name: 'Personal Care', emoji: '💇', color: 'c15', kind: 'expense', essential: false, builtinKey: 'personal' },
  { id: 'cat-gifts', name: 'Gifts & Donations', emoji: '🎁', color: 'c9', kind: 'expense', essential: false, builtinKey: 'gifts' },
  { id: 'cat-fees', name: 'Fees & Interest', emoji: '🧾', color: 'c12', kind: 'expense', essential: false, builtinKey: 'fees' },
  { id: 'cat-other', name: 'Other', emoji: '📦', color: 'c16', kind: 'expense', essential: false, builtinKey: null },
];

export const DEFAULT_INCOME_CATEGORIES: SeedCategory[] = [
  { id: 'cat-salary', name: 'Paycheck', emoji: '💼', color: 'c6', kind: 'income', builtinKey: 'salary' },
  { id: 'cat-side', name: 'Side Income', emoji: '💸', color: 'c3', kind: 'income', builtinKey: 'side' },
  { id: 'cat-support', name: 'Family & Aid', emoji: '🤝', color: 'c7', kind: 'income', builtinKey: 'support' },
  { id: 'cat-refunds', name: 'Refunds', emoji: '↩️', color: 'c14', kind: 'income', builtinKey: 'refunds' },
  { id: 'cat-interest', name: 'Interest & Other', emoji: '📈', color: 'c5', kind: 'income', builtinKey: 'interest' },
];

export function defaultCategories(): Category[] {
  return [...DEFAULT_EXPENSE_CATEGORIES, ...DEFAULT_INCOME_CATEGORIES].map((c, i) => ({ ...c, order: i }));
}

export function defaultAccounts(): Account[] {
  return [
    { id: 'acct-checking', name: 'Checking / Debit', type: 'checking', startingBalance: 0, order: 0 },
    { id: 'acct-cash', name: 'Cash', type: 'cash', startingBalance: 0, order: 1 },
  ];
}
