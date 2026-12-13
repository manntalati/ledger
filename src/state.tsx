import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, postDueRecurring } from './db/db';
import type { Account, AccountType, Category, CategoryKind, CreditScore, Recurring, Transaction } from './lib/types';
import type { TxDraft } from './db/db';
import { currentMonth, today as todayISO } from './lib/dates';
import { setCurrency } from './lib/money';

// ---------------- data ----------------

export interface LedgerData {
  ready: boolean;
  txs: Transaction[];
  categories: Category[];
  catMap: Map<string, Category>;
  accounts: Account[];
  accMap: Map<string, Account>;
  recurring: Recurring[];
  scores: CreditScore[];
  settings: Record<string, unknown>;
  today: string;
}

const DataCtx = createContext<LedgerData | null>(null);

function useToday() {
  const [t, setT] = useState(todayISO());
  useEffect(() => {
    const tick = () => setT(todayISO());
    const id = setInterval(tick, 60_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  return t;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const today = useToday();
  const txs = useLiveQuery(() => db.transactions.toArray(), []);
  const categories = useLiveQuery(() => db.categories.orderBy('order').toArray(), []);
  const accounts = useLiveQuery(() => db.accounts.orderBy('order').toArray(), []);
  const recurring = useLiveQuery(() => db.recurring.toArray(), []);
  const scores = useLiveQuery(() => db.scores.orderBy('date').toArray(), []);
  const settingsRows = useLiveQuery(() => db.settings.toArray(), []);

  // Post rent/subscriptions etc. that came due since the app was last opened.
  useEffect(() => {
    postDueRecurring(today).catch(console.error);
  }, [today]);

  const value = useMemo<LedgerData>(() => {
    const settings: Record<string, unknown> = {};
    for (const r of settingsRows ?? []) settings[r.key] = r.value;
    setCurrency((settings.currency as string) || 'USD');
    const cats = categories ?? [];
    const accs = accounts ?? [];
    return {
      ready: !!(txs && categories && accounts && recurring && scores && settingsRows),
      txs: txs ?? [],
      categories: cats,
      catMap: new Map(cats.map((c) => [c.id, c])),
      accounts: accs,
      accMap: new Map(accs.map((a) => [a.id, a])),
      recurring: recurring ?? [],
      scores: scores ?? [],
      settings,
      today,
    };
  }, [txs, categories, accounts, recurring, scores, settingsRows, today]);

  return <DataCtx.Provider value={value}>{children}</DataCtx.Provider>;
}

export function useData(): LedgerData {
  const v = useContext(DataCtx);
  if (!v) throw new Error('DataProvider missing');
  return v;
}

// ---------------- UI: routes, sheets, toasts ----------------

export type Sheet =
  | { kind: 'tx'; tx?: Transaction; preset?: Partial<TxDraft> }
  | { kind: 'category'; category?: Category; categoryKind?: CategoryKind }
  | { kind: 'account'; account?: Account; accountType?: AccountType }
  | { kind: 'recurring'; rec?: Recurring; preset?: Partial<Recurring> }
  | { kind: 'score'; score?: CreditScore }
  | { kind: 'import' };

export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void };
}

export interface ActivityFilter {
  categoryId?: string;
  accountId?: string;
  type?: 'expense' | 'income' | 'transfer';
}

interface UIState {
  route: string;
  navigate: (route: string) => void;
  month: string;
  setMonth: (m: string) => void;
  sheets: Sheet[];
  openSheet: (s: Sheet) => void;
  closeSheet: () => void;
  toast: Toast | null;
  showToast: (message: string, action?: Toast['action']) => void;
  activityFilter: ActivityFilter;
  setActivityFilter: (f: ActivityFilter) => void;
}

const UICtx = createContext<UIState | null>(null);

function readRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  return h || 'home';
}

export function UIProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState(readRoute);
  const [month, setMonth] = useState(currentMonth);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>({});
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const onHash = () => {
      setRoute(readRoute());
      setSheets([]); // e.g. Android back gesture: don't leave a sheet floating over the next screen
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const navigate = useCallback((r: string) => {
    if (readRoute() === r) return;
    location.hash = `#/${r}`;
  }, []);

  const openSheet = useCallback((s: Sheet) => setSheets((st) => [...st, s]), []);
  const closeSheet = useCallback(() => setSheets((st) => st.slice(0, -1)), []);

  const showToast = useCallback((message: string, action?: Toast['action']) => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), message, action });
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 5000 : 2600);
  }, []);

  const value = useMemo(
    () => ({
      route,
      navigate,
      month,
      setMonth,
      sheets,
      openSheet,
      closeSheet,
      toast,
      showToast,
      activityFilter,
      setActivityFilter,
    }),
    [route, navigate, month, sheets, openSheet, closeSheet, toast, showToast, activityFilter],
  );
  return <UICtx.Provider value={value}>{children}</UICtx.Provider>;
}

export function useUI(): UIState {
  const v = useContext(UICtx);
  if (!v) throw new Error('UIProvider missing');
  return v;
}
