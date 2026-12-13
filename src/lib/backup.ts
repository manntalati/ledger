import type { BackupFile } from './types';

export function validateBackup(x: unknown): x is BackupFile {
  if (!x || typeof x !== 'object') return false;
  const b = x as BackupFile;
  if (b.app !== 'ledger' || b.version !== 1 || !b.data) return false;
  const d = b.data;
  return [d.transactions, d.categories, d.accounts].every(Array.isArray);
}
