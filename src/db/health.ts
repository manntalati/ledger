import { db } from './db';

/**
 * iOS home-screen apps lose their IndexedDB connection now and then (typically after sitting in the
 * background), and storage can fail to open on a cold launch. Reads then fail with errors like
 * "UnknownError: Connection to Indexed Database server lost". These helpers spot those errors and
 * get a working connection back, by reopening the database and, failing that, reloading the page.
 */

const STORAGE_ERRORS = new Set([
  'UnknownError',
  'InvalidStateError',
  'DatabaseClosedError',
  'OpenFailedError',
  'TransactionInactiveError',
  'TimeoutError',
  'MissingAPIError',
  'InternalError',
]);

/** True when an error means "storage isn't reachable right now" rather than "this data is wrong". */
export function isStorageError(e: unknown, depth = 0): boolean {
  if (!e || typeof e !== 'object' || depth > 3) return false;
  const { name, message, inner } = e as { name?: unknown; message?: unknown; inner?: unknown };
  if (typeof name === 'string' && STORAGE_ERRORS.has(name)) return true;
  if (typeof message === 'string' && /indexed ?db|connection .*lost|database .*(closed|server)/i.test(message)) return true;
  return isStorageError(inner, depth + 1);
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('Storage did not respond'), { name: 'TimeoutError' })), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

/** A cheap read that has to reach IndexedDB; false if storage is broken or hanging. */
export async function probeStorage(): Promise<boolean> {
  try {
    await withTimeout(db.settings.count(), 3000);
    return true;
  } catch (e) {
    console.warn('Ledger: storage check failed', e);
    return false;
  }
}

/** Drop the current connection, open a fresh one and make sure a read works on it. */
export async function reconnectStorage(): Promise<boolean> {
  try {
    db.close({ disableAutoOpen: false });
    await withTimeout(db.open(), 5000);
    await withTimeout(db.settings.count(), 3000);
    return true;
  } catch (e) {
    console.warn('Ledger: reconnecting to storage failed', e);
    return false;
  }
}

// Shared with the start-up watchdog in index.html, so the two never reload each other in a loop.
const RELOAD_KEY = 'ledger:recoveryReloadAt';
const RELOAD_WINDOW_MS = 60_000;

/** Reload the page unless we already did so in the last minute. Returns whether it is reloading. */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < RELOAD_WINDOW_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // without sessionStorage we can't tell a loop apart, so don't risk one
  }
  location.reload();
  return true;
}

/** Tell the index.html watchdog the app is up (or showing its own error screen). */
export function markStarted() {
  (window as Window & { __ledgerStarted?: () => void }).__ledgerStarted?.();
}
