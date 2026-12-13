import { useEffect, useMemo, useRef, useState } from 'react';
import { Sheet, Toggle, accountLabel } from '../components/ui';
import { Icon } from '../components/Icon';
import { useData, useUI } from '../state';
import type { Transaction, TxType, Frequency } from '../lib/types';
import { saveTransaction, deleteTransaction, saveRecurring, setSetting, db, type TxDraft } from '../db/db';
import { parseAmount, centsToInput, fmt } from '../lib/money';
import { classifier, AUTO_SELECT_THRESHOLD } from '../lib/classifier';
import { advance } from '../lib/recurring';

export function TxSheet({ tx, preset, onClose }: { tx?: Transaction; preset?: Partial<TxDraft>; onClose: () => void }) {
  const { categories, accounts, txs, settings, today } = useData();
  const { showToast, openSheet } = useUI();
  const editing = !!tx;
  const init = { ...preset, ...tx };

  const activeAccounts = accounts.filter((a) => !a.archived || a.id === init.accountId || a.id === init.toAccountId);
  const lastAccount = (settings.lastAccountId as string) || '';
  const defaultAccount =
    init.accountId ?? (activeAccounts.some((a) => a.id === lastAccount) ? lastAccount : activeAccounts[0]?.id ?? '');

  const [type, setType] = useState<TxType>(init.type ?? 'expense');
  const [amount, setAmount] = useState(init.amount ? centsToInput(init.amount) : '');
  const [description, setDescription] = useState(init.description ?? '');
  const [categoryId, setCategoryId] = useState<string | null>(init.categoryId ?? null);
  const [touched, setTouched] = useState(editing || !!init.categoryId);
  const [accountId, setAccountId] = useState(defaultAccount);
  const [toAccountId, setToAccountId] = useState<string>(
    init.toAccountId ?? activeAccounts.find((a) => a.type === 'credit' && a.id !== defaultAccount)?.id ?? '',
  );
  const [date, setDate] = useState(init.date ?? today);
  const [note, setNote] = useState(init.note ?? '');
  const [repeat, setRepeat] = useState(false);
  const [frequency, setFrequency] = useState<Frequency>('monthly');
  const [showNote, setShowNote] = useState(!!init.note);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) amountRef.current?.focus();
  }, [editing]);

  const kind = type === 'income' ? 'income' : 'expense';
  const cats = categories.filter((c) => c.kind === kind && (!c.archived || c.id === categoryId));

  const suggestions = useMemo(() => {
    if (type === 'transfer' || description.trim().length < 2) return [];
    return classifier.classify({ description, type: kind }, { categories, history: txs });
  }, [description, type, kind, categories, txs]);
  const top = suggestions[0];

  useEffect(() => {
    if (touched || type === 'transfer') return;
    if (top && top.confidence >= AUTO_SELECT_THRESHOLD) setCategoryId(top.categoryId);
  }, [top, touched, type]);

  // Reset category when switching between expense/income
  const switchType = (t: TxType) => {
    setType(t);
    if (t !== type) {
      setCategoryId(null);
      setTouched(false);
    }
  };

  const pastDescriptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of [...txs].sort((a, b) => b.createdAt - a.createdAt)) {
      const d = t.description.trim();
      if (!d || seen.has(d.toLowerCase())) continue;
      seen.add(d.toLowerCase());
      out.push(d);
      if (out.length >= 150) break;
    }
    return out;
  }, [txs]);

  const cents = parseAmount(amount);
  const valid =
    cents != null &&
    cents > 0 &&
    !!accountId &&
    !!date &&
    (type === 'transfer' ? !!toAccountId && toAccountId !== accountId : !!categoryId);

  const toAcc = accounts.find((a) => a.id === toAccountId);

  async function save(again: boolean) {
    if (!valid || cents == null) return;
    const draft: TxDraft = {
      id: tx?.id,
      type,
      amount: Math.abs(cents),
      date,
      description: description.trim() || (type === 'transfer' ? (toAcc?.type === 'credit' ? `Payment to ${toAcc.name}` : 'Transfer') : ''),
      categoryId: type === 'transfer' ? null : categoryId,
      accountId,
      toAccountId: type === 'transfer' ? toAccountId : null,
      note: note.trim() || undefined,
      recurringId: tx?.recurringId ?? null,
    };
    await saveTransaction(draft);
    await setSetting('lastAccountId', accountId);
    if (repeat && !editing && type !== 'transfer' && categoryId) {
      await saveRecurring({
        description: draft.description,
        amount: draft.amount,
        type,
        categoryId,
        accountId,
        frequency,
        nextDate: advance(date, frequency),
        active: true,
      });
    }
    showToast(editing ? 'Saved' : `Added ${fmt(draft.amount)}${repeat ? ' · repeats ' + frequency : ''}`);
    if (again) {
      setAmount('');
      setDescription('');
      setCategoryId(null);
      setTouched(false);
      setNote('');
      setRepeat(false);
      amountRef.current?.focus();
    } else onClose();
  }

  async function remove() {
    if (!tx) return;
    await deleteTransaction(tx.id);
    onClose();
    showToast('Transaction deleted', { label: 'Undo', run: () => db.transactions.put(tx) });
  }

  const title = editing ? 'Edit transaction' : type === 'income' ? 'Add income' : type === 'transfer' ? 'Card payment / transfer' : 'Add expense';

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="segmented" style={{ marginBottom: 6 }}>
        {(['expense', 'income', 'transfer'] as TxType[]).map((t) => (
          <button key={t} aria-pressed={type === t} onClick={() => switchType(t)}>
            {t === 'expense' ? 'Expense' : t === 'income' ? 'Income' : 'Pay card'}
          </button>
        ))}
      </div>

      <label className="amount-input">
        <span className="sym">$</span>
        <input
          ref={amountRef}
          inputMode="decimal"
          placeholder="0"
          aria-label="Amount"
          value={amount}
          onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,]/g, ''))}
          onKeyDown={(e) => e.key === 'Enter' && save(false)}
        />
      </label>

      <label className="field">
        <span className="label">{type === 'transfer' ? 'Description (optional)' : type === 'income' ? 'From' : 'Where / what'}</span>
        <input
          className="input"
          list="past-descriptions"
          placeholder={type === 'income' ? 'e.g. Paycheck' : type === 'transfer' ? 'e.g. Card payment' : 'e.g. Chipotle, Uber, Kroger'}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="done"
        />
        <datalist id="past-descriptions">
          {pastDescriptions.map((d) => (
            <option key={d} value={d} />
          ))}
        </datalist>
      </label>

      {type !== 'transfer' && top && (
        <div className="suggest">
          <Icon name="sparkle" size={14} />
          {categoryId === top.categoryId ? (
            <span>
              Auto-categorized: {top.reason}
            </span>
          ) : (
            <span>
              Suggestion:{' '}
              <button
                className="link"
                style={{ color: 'var(--accent-text)', fontWeight: 600 }}
                onClick={() => {
                  setCategoryId(top.categoryId);
                  setTouched(true);
                }}
              >
                {categories.find((c) => c.id === top.categoryId)?.emoji} {categories.find((c) => c.id === top.categoryId)?.name}
              </button>
            </span>
          )}
        </div>
      )}

      {type !== 'transfer' ? (
        <div className="field">
          <span className="label">Category</span>
          <div className="cat-grid">
            {cats.map((c) => (
              <button
                key={c.id}
                className="cat-option"
                style={{ ['--cat' as string]: `var(--${c.color})` }}
                aria-pressed={categoryId === c.id}
                onClick={() => {
                  setCategoryId(c.id);
                  setTouched(true);
                }}
              >
                {!touched && top?.categoryId === c.id && categoryId === c.id && <span className="spark">✨</span>}
                <span className="e">{c.emoji}</span>
                {c.name}
              </button>
            ))}
            <button className="cat-option" onClick={() => openSheet({ kind: 'category', categoryKind: kind })}>
              <span className="e">＋</span>New
            </button>
          </div>
        </div>
      ) : null}

      <div className="input-row">
        <label className="field">
          <span className="label">{type === 'transfer' ? 'From' : type === 'income' ? 'Into' : 'Paid with'}</span>
          <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {activeAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </label>
        {type === 'transfer' ? (
          <label className="field">
            <span className="label">To</span>
            <select className="input" value={toAccountId} onChange={(e) => setToAccountId(e.target.value)}>
              <option value="">Choose…</option>
              {activeAccounts
                .filter((a) => a.id !== accountId)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {accountLabel(a)}
                  </option>
                ))}
            </select>
          </label>
        ) : (
          <label className="field">
            <span className="label">Date</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        )}
      </div>
      {type === 'transfer' && (
        <label className="field">
          <span className="label">Date</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          <div className="hint">
            {toAcc?.type === 'credit'
              ? 'Card payments lower the card balance (and your utilization). They are not counted as spending.'
              : 'Moving money between your own accounts is not counted as spending.'}
          </div>
        </label>
      )}

      {showNote ? (
        <label className="field">
          <span className="label">Note</span>
          <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        </label>
      ) : (
        <button className="small" style={{ color: 'var(--accent-text)', marginBottom: 14 }} onClick={() => setShowNote(true)}>
          + Add note
        </button>
      )}

      {!editing && type !== 'transfer' && (
        <>
          <Toggle
            label="Repeats"
            hint="Rent, subscriptions, paychecks… posted automatically"
            checked={repeat}
            onChange={setRepeat}
          />
          {repeat && (
            <div className="segmented" style={{ marginTop: -6, marginBottom: 14 }}>
              {(['weekly', 'biweekly', 'monthly', 'yearly'] as Frequency[]).map((f) => (
                <button key={f} aria-pressed={frequency === f} onClick={() => setFrequency(f)}>
                  {f === 'biweekly' ? '2 wks' : f[0].toUpperCase() + f.slice(1)}
                </button>
              ))}
            </div>
          )}
        </>
      )}

      <div className="stack">
        <button className="btn primary block" disabled={!valid} onClick={() => save(false)}>
          {editing ? 'Save changes' : 'Save'}
        </button>
        {!editing && (
          <button className="btn block" disabled={!valid} onClick={() => save(true)}>
            Save & add another
          </button>
        )}
        {editing && (
          <button className="btn danger block" onClick={remove}>
            <Icon name="trash" size={18} /> Delete
          </button>
        )}
        {!valid && cents != null && cents > 0 && type !== 'transfer' && !categoryId && (
          <div className="center small muted">Pick a category to save</div>
        )}
      </div>
    </Sheet>
  );
}
