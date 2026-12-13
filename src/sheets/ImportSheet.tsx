import { useMemo, useState } from 'react';
import { Sheet, Toggle, accountLabel } from '../components/ui';
import { useData, useUI } from '../state';
import { parseCSV, detectColumns, extractRows, guessPurchasesNegative, dedupeKey, type RawRow } from '../lib/csv';
import { classifier, looksLikeCardPayment, AUTO_SELECT_THRESHOLD } from '../lib/classifier';
import { db } from '../db/db';
import { uid } from '../lib/id';
import { fmt } from '../lib/money';
import { shortDate } from '../lib/dates';
import type { Transaction } from '../lib/types';

interface Planned {
  row: RawRow;
  type: Transaction['type'];
  amount: number;
  categoryId: string | null;
  skip: boolean;
  reason?: string;
}

export function ImportSheet({ onClose }: { onClose: () => void }) {
  const { accounts, categories, txs } = useData();
  const { showToast } = useUI();
  const [rows, setRows] = useState<RawRow[] | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const active = accounts.filter((a) => !a.archived);
  const [accountId, setAccountId] = useState(active.find((a) => a.type === 'credit')?.id ?? active[0]?.id ?? '');
  const [purchasesNegative, setPurchasesNegative] = useState(true);
  const [payFrom, setPayFrom] = useState(active.find((a) => a.type === 'checking')?.id ?? '');
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);

  const account = accounts.find((a) => a.id === accountId);
  const isCard = account?.type === 'credit';

  async function onFile(file: File) {
    setError('');
    setOverrides({});
    setFileName(file.name);
    const text = await file.text();
    const table = parseCSV(text);
    // Some banks put a few lines of preamble before the header row.
    let headerIdx = -1;
    let map = null;
    for (let i = 0; i < Math.min(10, table.length); i++) {
      map = detectColumns(table[i]);
      if (map) {
        headerIdx = i;
        break;
      }
    }
    if (!map) {
      setRows(null);
      setError('Could not find Date, Description and Amount columns in this file. Is it a CSV export from your bank or card?');
      return;
    }
    const raw = extractRows(table.slice(headerIdx + 1), map);
    if (!raw.length) {
      setRows(null);
      setError('No transactions found in this file.');
      return;
    }
    setPurchasesNegative(guessPurchasesNegative(raw));
    setRows(raw);
  }

  const existing = useMemo(() => new Set(txs.map((t) => dedupeKey(t))), [txs]);

  const planned: Planned[] = useMemo(() => {
    if (!rows) return [];
    return rows.map((row, i) => {
      const outflow = purchasesNegative ? row.signed < 0 : row.signed > 0;
      const amount = Math.abs(row.signed);
      const payment = looksLikeCardPayment(row.description);
      let type: Transaction['type'] = outflow ? 'expense' : 'income';
      let skip = false;
      let reason: string | undefined;
      if (payment) {
        if (isCard && !outflow) {
          type = 'transfer';
          reason = payFrom ? 'Card payment' : 'Card payment (skipped: pick “paid from”)';
          skip = !payFrom;
        } else if (!isCard && outflow) {
          skip = true;
          reason = 'Looks like a card payment: import it from the card’s CSV instead';
        }
      }
      let categoryId: string | null = null;
      if (type !== 'transfer') {
        const s = classifier.classify({ description: row.description, type }, { categories, history: txs })[0];
        if (s && s.confidence >= AUTO_SELECT_THRESHOLD - 0.1) categoryId = s.categoryId;
        if (!categoryId && type === 'income' && isCard) categoryId = categories.find((c) => c.id === 'cat-refunds')?.id ?? null;
      }
      if (overrides[i] !== undefined) categoryId = overrides[i] || null;
      const key =
        type === 'transfer'
          ? dedupeKey({ accountId: payFrom, date: row.date, amount, description: row.description })
          : dedupeKey({ accountId, date: row.date, amount, description: row.description });
      if (existing.has(key)) {
        skip = true;
        reason = 'Already imported';
      }
      return { row, type, amount, categoryId, skip, reason };
    });
  }, [rows, purchasesNegative, isCard, payFrom, categories, txs, accountId, existing, overrides]);

  const toImport = planned.filter((p) => !p.skip);
  const uncategorized = toImport.filter((p) => p.type !== 'transfer' && !p.categoryId).length;

  async function doImport() {
    setBusy(true);
    const now = Date.now();
    const records: Transaction[] = toImport.map((p, i) => ({
      id: uid(),
      type: p.type,
      amount: p.amount,
      date: p.row.date,
      description: p.row.description,
      categoryId: p.type === 'transfer' ? null : p.categoryId,
      accountId: p.type === 'transfer' ? payFrom : accountId,
      toAccountId: p.type === 'transfer' ? accountId : null,
      note: undefined,
      recurringId: null,
      createdAt: now + i,
      updatedAt: now + i,
    }));
    await db.transactions.bulkAdd(records);
    setBusy(false);
    showToast(`Imported ${records.length} transactions`, {
      label: 'Undo',
      run: () => db.transactions.bulkDelete(records.map((r) => r.id)),
    });
    onClose();
  }

  const expenseCats = categories.filter((c) => c.kind === 'expense' && !c.archived);
  const incomeCats = categories.filter((c) => c.kind === 'income' && !c.archived);

  return (
    <Sheet title="Import bank CSV" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Download a CSV of transactions from your bank or card website (look for “Download” or “Export” on the activity page), then
        pick it here. Rows are auto-categorized and duplicates are skipped.
      </p>
      <label className="btn block" style={{ marginBottom: 14 }}>
        {fileName ? `📄 ${fileName}` : 'Choose CSV file'}
        <input type="file" accept=".csv,text/csv,text/plain" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      </label>
      {error && <div className="card small" data-level="critical">{error}</div>}

      {rows && (
        <>
          <label className="field">
            <span className="label">These transactions are from</span>
            <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {active.map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(a)}
                </option>
              ))}
            </select>
          </label>
          <Toggle
            label="Purchases are negative numbers"
            hint={`Guessed from the file. Flip this if spending shows up as income below.`}
            checked={purchasesNegative}
            onChange={setPurchasesNegative}
          />
          {isCard && planned.some((p) => looksLikeCardPayment(p.row.description)) && (
            <label className="field">
              <span className="label">Card payments were paid from</span>
              <select className="input" value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>
                <option value="">Skip card payments</option>
                {active
                  .filter((a) => a.id !== accountId)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a)}
                    </option>
                  ))}
              </select>
            </label>
          )}

          <div className="row between" style={{ margin: '4px 2px 6px' }}>
            <b>
              {toImport.length} to import
            </b>
            <span className="small muted">
              {planned.length - toImport.length} skipped{uncategorized ? ` · ${uncategorized} need a category` : ''}
            </span>
          </div>
          <div>
            {planned.slice(0, 300).map((p, i) => (
              <div key={i} className={`import-row ${p.skip ? 'skip' : ''}`}>
                <span className="ellipsis">
                  <span className="muted">{shortDate(p.row.date)}</span> {p.row.description}
                </span>
                <span className={`num ${p.type === 'income' ? 'pos' : ''}`} style={{ fontWeight: 600 }}>
                  {p.type === 'expense' ? '−' : p.type === 'income' ? '+' : '↔'}
                  {fmt(p.amount)}
                </span>
                {p.reason && <span className="small muted" style={{ gridColumn: '1 / -1' }}>{p.reason}</span>}
                {!p.skip && p.type !== 'transfer' && (
                  <select className="input" value={p.categoryId ?? ''} onChange={(e) => setOverrides((o) => ({ ...o, [i]: e.target.value }))}>
                    <option value="">❔ Uncategorized</option>
                    {(p.type === 'income' ? incomeCats : expenseCats).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.emoji} {c.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
            {planned.length > 300 && <div className="small muted center">…and {planned.length - 300} more</div>}
          </div>
          <div style={{ position: 'sticky', bottom: 0, background: 'var(--surface)', padding: '12px 0 4px' }}>
            <button className="btn primary block" disabled={!toImport.length || busy} onClick={doImport}>
              Import {toImport.length} transactions
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
