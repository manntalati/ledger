import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { LedgerDB, useDatabase, db } from '../src/db/db';
import { isStorageError, probeStorage, reconnectStorage } from '../src/db/health';

describe('isStorageError', () => {
  it('recognises the iOS lost-connection error, raw and as Dexie wraps it', () => {
    const raw = { name: 'UnknownError', message: 'Connection to Indexed Database server lost. Refresh the page to try again' };
    expect(isStorageError(raw)).toBe(true);
    expect(isStorageError(new Dexie.OpenFailedError('open failed', raw))).toBe(true);
    expect(isStorageError(new Dexie.DatabaseClosedError())).toBe(true);
    expect(isStorageError({ name: 'AbortError', message: 'Transaction aborted', inner: raw })).toBe(true);
    expect(isStorageError(new Error('IndexedDB is not available'))).toBe(true);
  });

  it('leaves data problems and unrelated failures alone', () => {
    expect(isStorageError(new Dexie.ConstraintError('Key already exists'))).toBe(false);
    expect(isStorageError(new TypeError("Cannot read properties of undefined (reading 'name')"))).toBe(false);
    expect(isStorageError({ name: 'AbortError', message: 'Share canceled' })).toBe(false);
    expect(isStorageError({ name: 'NotAllowedError', message: 'Clipboard read denied' })).toBe(false);
    expect(isStorageError(null)).toBe(false);
    expect(isStorageError('UnknownError')).toBe(false);
  });
});

describe('reconnectStorage', () => {
  it('reopens a closed database and keeps its data', async () => {
    useDatabase(new LedgerDB('health-test'));
    await db.open();
    await db.settings.put({ key: 'currency', value: 'EUR' });

    db.close({ disableAutoOpen: true });
    expect(await probeStorage()).toBe(false);

    expect(await reconnectStorage()).toBe(true);
    expect(await probeStorage()).toBe(true);
    expect((await db.settings.get('currency'))?.value).toBe('EUR');
  });
});
