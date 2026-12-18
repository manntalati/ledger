import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, postDueRecurring } from './db/db';
import { isStorageError, markStarted, probeStorage, reconnectStorage, reloadOnce } from './db/health';
import { ErrorScreen } from './components/ErrorScreen';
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
  /** Call when a database read or write failed: reconnects, and reloads the app if that doesn't help. */
  recoverStorage: (cause: unknown) => void;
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

type QueryResult<T> = { ok: true; value: T } | { ok: false };

/**
 * useLiveQuery rethrows a failed read while rendering, and an uncaught render error makes React
 * remove the whole app: a blank screen. Catch it here and hand it to the recovery path instead.
 */
function useTable<T>(query: () => Promise<T>, gen: number, onError: (e: unknown) => void): T | undefined {
  const r = useLiveQuery(
    () =>
      query().then(
        (value): QueryResult<T> => ({ ok: true, value }),
        (e): QueryResult<T> => {
          onError(e);
          return { ok: false };
        },
      ),
    [gen],
  );
  return r?.ok ? r.value : undefined;
}

export function DataProvider({ children }: { children: ReactNode }) {
  const today = useToday();
  // Bumped after reconnecting, so every query subscribes again on the fresh connection.
  const [gen, setGen] = useState(0);
  const [failure, setFailure] = useState<{ error: unknown } | null>(null);
  const recovering = useRef(false);
  const reconnects = useRef<number[]>([]);

  const recoverStorage = useCallback(async (cause: unknown) => {
    if (recovering.current) return;
    recovering.current = true;
    console.warn('Ledger: storage error, reconnecting', cause);
    try {
      // Reconnecting that keeps "working" while reads keep failing would loop; after 3 tries in 30s, reload instead.
      const now = Date.now();
      reconnects.current = reconnects.current.filter((t) => now - t < 30_000);
      const giveUp = reconnects.current.length >= 3;
      if (!giveUp && (await reconnectStorage())) {
        reconnects.current.push(now);
        setFailure(null);
        setGen((g) => g + 1);
      } else if (!reloadOnce()) {
        setFailure({ error: cause });
      }
    } finally {
      recovering.current = false;
    }
  }, []);

  const onReadError = useCallback(
    (e: unknown) => {
      if (isStorageError(e)) recoverStorage(e);
      else setFailure({ error: e });
    },
    [recoverStorage],
  );

  const txs = useTable(() => db.transactions.toArray(), gen, onReadError);
  const categories = useTable(() => db.categories.orderBy('order').toArray(), gen, onReadError);
  const accounts = useTable(() => db.accounts.orderBy('order').toArray(), gen, onReadError);
  const recurring = useTable(() => db.recurring.toArray(), gen, onReadError);
  const scores = useTable(() => db.scores.orderBy('date').toArray(), gen, onReadError);
  const settingsRows = useTable(() => db.settings.toArray(), gen, onReadError);

  // Post rent/subscriptions etc. that came due since the app was last opened.
  useEffect(() => {
    postDueRecurring(today).catch((e) => (isStorageError(e) ? recoverStorage(e) : console.error(e)));
  }, [today, gen, recoverStorage]);

  // Coming back to the app is when iOS has usually dropped the connection: check before the user taps anything.
  useEffect(() => {
    let lastCheck = 0;
    const check = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 2000) return;
      lastCheck = Date.now();
      probeStorage().then((ok) => {
        if (!ok) recoverStorage(new Error("Storage stopped responding while Ledger was in the background"));
      });
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
    };
  }, [recoverStorage]);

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
      recoverStorage,
    };
  }, [txs, categories, accounts, recurring, scores, settingsRows, today, recoverStorage]);

  useEffect(() => {
    if (value.ready) markStarted();
  }, [value.ready]);

  // Automatic recovery has run out of options; a reload the user asks for always goes ahead.
  if (failure) return <ErrorScreen error={failure.error} full />;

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
