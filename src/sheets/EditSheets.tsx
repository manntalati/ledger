import { useState } from 'react';
import { Sheet, Toggle, accountLabel } from '../components/ui';
import { Icon } from '../components/Icon';
import { useData, useUI } from '../state';
import type { Account, AccountType, Category, CategoryKind, ColorSlot, CreditScore, Frequency, Recurring } from '../lib/types';
import { COLOR_SLOTS, nextFreeColor } from '../lib/types';
import {
  saveCategory,
  removeCategory,
  mergeCategory,
  saveAccount,
  removeAccount,
  saveRecurring,
  deleteRecurring,
  saveScore,
  deleteScore,
  db,
} from '../db/db';
import { parseAmount, centsToInput } from '../lib/money';
import { FREQ_LABEL } from '../lib/recurring';
import { scoreBand } from '../lib/credit';

const EMOJIS = [
  '🍔', '☕', '🍕', '🍣', '🍺', '🛒', '🏠', '💡', '📱', '🚗', '⛽', '🚌', '✈️', '🏨', '🛍️', '👕',
  '💄', '💇', '🎉', '🎬', '🎮', '🎵', '📺', '📚', '🎓', '🩺', '💊', '🏋️', '🐶', '👶', '🎁', '❤️',
  '🧾', '💳', '🏦', '💼', '💸', '📈', '↩️', '🤝', '🧹', '🔧', '💻', '🧠', '⚽', '🏀', '🚲', '📦',
];

const SLOT_NAMES: Record<ColorSlot, string> = {
  c1: 'Periwinkle', c2: 'Peach', c3: 'Sky', c4: 'Rose', c5: 'Butter', c6: 'Mint', c7: 'Lavender', c8: 'Pistachio',
  c9: 'Orchid', c10: 'Sage', c11: 'Iris', c12: 'Coral', c13: 'Aqua', c14: 'Apricot', c15: 'Blush', c16: 'Olive',
};

export function CategorySheet({ category, categoryKind, onClose }: { category?: Category; categoryKind?: CategoryKind; onClose: () => void }) {
  const { categories } = useData();
  const { showToast } = useUI();
  const editing = !!category;
  const [name, setName] = useState(category?.name ?? '');
  const [emoji, setEmoji] = useState(category?.emoji ?? '📦');
  const [kind, setKind] = useState<CategoryKind>(category?.kind ?? categoryKind ?? 'expense');
  const [color, setColor] = useState<ColorSlot>(category?.color ?? nextFreeColor(categories, category?.kind ?? categoryKind ?? 'expense'));
  const sharing = categories.filter((c) => c.id !== category?.id && !c.archived && c.kind === kind && c.color === color);
  const [budget, setBudget] = useState(category?.budget ? centsToInput(category.budget) : '');
  const [essential, setEssential] = useState(category?.essential ?? false);
  const [keywords, setKeywords] = useState((category?.keywords ?? []).join(', '));
  const [mergeTo, setMergeTo] = useState('');

  const budgetCents = budget.trim() ? parseAmount(budget) : null;
  const valid = name.trim().length > 0 && (budgetCents == null || budgetCents >= 0);

  async function save() {
    if (!valid) return;
    await saveCategory({
      id: category?.id,
      name: name.trim(),
      emoji: emoji.trim() || '📦',
      color,
      kind,
      budget: kind === 'expense' && budgetCents ? budgetCents : null,
      essential: kind === 'expense' ? essential : undefined,
      keywords: keywords
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean),
      builtinKey: category?.builtinKey ?? null,
      archived: category?.archived ?? false,
    });
    showToast(editing ? 'Category saved' : `Created ${emoji} ${name.trim()}`);
    onClose();
  }

  async function remove() {
    if (!category) return;
    const res = await removeCategory(category.id);
    showToast(res === 'archived' ? 'Archived: hidden, past transactions kept' : 'Category deleted', {
      label: 'Undo',
      run: () => db.categories.put(category),
    });
    onClose();
  }

  async function merge() {
    if (!category || !mergeTo) return;
    const target = categories.find((c) => c.id === mergeTo);
    if (!confirm(`Move every ${category.name} transaction into ${target?.name} and delete ${category.name}?`)) return;
    await mergeCategory(category.id, mergeTo);
    showToast(`Merged into ${target?.name}`);
    onClose();
  }

  return (
    <Sheet title={editing ? 'Edit category' : 'New category'} onClose={onClose}>
      {!editing && (
        <div className="segmented" style={{ marginBottom: 14 }}>
          <button aria-pressed={kind === 'expense'} onClick={() => setKind('expense')}>
            Spending
          </button>
          <button aria-pressed={kind === 'income'} onClick={() => setKind('income')}>
            Income
          </button>
        </div>
      )}
      <div className="input-row" style={{ alignItems: 'flex-end' }}>
        <label className="field" style={{ flex: '0 0 72px' }}>
          <span className="label">Icon</span>
          <input className="input center" style={{ fontSize: 22 }} value={emoji} onChange={(e) => setEmoji(e.target.value)} maxLength={4} />
        </label>
        <label className="field">
          <span className="label">Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Coffee" autoCapitalize="words" />
        </label>
      </div>
      <div className="emoji-grid" style={{ marginTop: -6, marginBottom: 14 }}>
        {EMOJIS.map((e) => (
          <button key={e} aria-pressed={emoji === e} onClick={() => setEmoji(e)}>
            {e}
          </button>
        ))}
      </div>
      <div className="field">
        <span className="label">Color</span>
        <div className="swatches">
          {COLOR_SLOTS.map((s) => (
            <button
              key={s}
              className="swatch"
              aria-label={SLOT_NAMES[s]}
              aria-pressed={color === s}
              style={{ ['--sw' as string]: `var(--${s})` }}
              onClick={() => setColor(s)}
            />
          ))}
        </div>
        <div className="hint">
          {SLOT_NAMES[color]}
          {sharing.length ? ` · also used by ${sharing.map((c) => c.name).join(', ')}` : ''}
        </div>
      </div>
      {kind === 'expense' && (
        <>
          <label className="field">
            <span className="label">Monthly budget</span>
            <input className="input" inputMode="decimal" placeholder="No budget" value={budget} onChange={(e) => setBudget(e.target.value)} />
            <div className="hint">You'll get a heads-up when you're on pace to go over.</div>
          </label>
          <Toggle
            label="This is a need"
            hint="Needs (rent, groceries) vs wants (dining, shopping). Cut suggestions focus on wants."
            checked={essential}
            onChange={setEssential}
          />
        </>
      )}
      <label className="field">
        <span className="label">Auto-categorize keywords</span>
        <input className="input" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="e.g. starbucks, dunkin, cafe" autoCapitalize="none" />
        <div className="hint">Comma-separated. Descriptions containing these words get filed here automatically.</div>
      </label>
      <div className="stack">
        <button className="btn primary block" disabled={!valid} onClick={save}>
          {editing ? 'Save' : 'Create category'}
        </button>
        {editing && category?.archived && (
          <button
            className="btn block"
            onClick={async () => {
              await db.categories.update(category.id, { archived: false });
              showToast('Category restored');
              onClose();
            }}
          >
            Restore category
          </button>
        )}
        {editing && !category?.archived && (
          <button className="btn danger block" onClick={remove}>
            <Icon name="trash" size={18} /> Delete category
          </button>
        )}
      </div>
      {editing && (
        <details className="card" style={{ marginTop: 16 }}>
          <summary>
            Merge into another category <Icon name="right" size={16} />
          </summary>
          <select className="input" value={mergeTo} onChange={(e) => setMergeTo(e.target.value)}>
            <option value="">Choose category…</option>
            {categories
              .filter((c) => c.kind === kind && c.id !== category?.id && !c.archived)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.emoji} {c.name}
                </option>
              ))}
          </select>
          <button className="btn block" style={{ marginTop: 10 }} disabled={!mergeTo} onClick={merge}>
            Merge
          </button>
        </details>
      )}
    </Sheet>
  );
}

const ACCOUNT_TYPES: { type: AccountType; label: string }[] = [
  { type: 'checking', label: 'Checking' },
  { type: 'credit', label: 'Credit card' },
  { type: 'savings', label: 'Savings' },
  { type: 'cash', label: 'Cash' },
];

export function AccountSheet({ account, accountType, onClose }: { account?: Account; accountType?: AccountType; onClose: () => void }) {
  const { showToast } = useUI();
  const editing = !!account;
  const [name, setName] = useState(account?.name ?? '');
  const [type, setType] = useState<AccountType>(account?.type ?? accountType ?? 'checking');
  const [starting, setStarting] = useState(account ? centsToInput(account.startingBalance) : '');
  const [limit, setLimit] = useState(account?.creditLimit ? centsToInput(account.creditLimit) : '');
  const [statementDay, setStatementDay] = useState(account?.statementDay ? String(account.statementDay) : '');
  const [dueDay, setDueDay] = useState(account?.dueDay ? String(account.dueDay) : '');
  const [apr, setApr] = useState(account?.apr != null ? String(account.apr) : '');

  const day = (s: string) => {
    const n = parseInt(s, 10);
    return n >= 1 && n <= 31 ? n : null;
  };
  const valid = name.trim().length > 0 && (starting.trim() === '' || parseAmount(starting) != null);

  async function save() {
    if (!valid) return;
    await saveAccount({
      id: account?.id,
      name: name.trim(),
      type,
      startingBalance: parseAmount(starting) ?? 0,
      creditLimit: type === 'credit' ? parseAmount(limit) : null,
      statementDay: type === 'credit' ? day(statementDay) : null,
      dueDay: type === 'credit' ? day(dueDay) : null,
      apr: type === 'credit' && apr.trim() ? parseFloat(apr) : null,
      archived: account?.archived ?? false,
    });
    showToast(editing ? 'Account saved' : `Added ${name.trim()}`);
    onClose();
  }

  async function remove() {
    if (!account) return;
    const res = await removeAccount(account.id);
    showToast(res === 'archived' ? 'Archived: hidden, history kept' : 'Account deleted', {
      label: 'Undo',
      run: () => db.accounts.put(account),
    });
    onClose();
  }

  return (
    <Sheet title={editing ? 'Edit account' : type === 'credit' ? 'Add credit card' : 'Add account'} onClose={onClose}>
      <div className="segmented" style={{ marginBottom: 14 }}>
        {ACCOUNT_TYPES.map((t) => (
          <button key={t.type} aria-pressed={type === t.type} onClick={() => setType(t.type)}>
            {t.label}
          </button>
        ))}
      </div>
      <label className="field">
        <span className="label">Name</span>
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={type === 'credit' ? 'e.g. Chase Freedom, Discover It' : 'e.g. Chase Checking'}
          autoCapitalize="words"
        />
      </label>
      <label className="field">
        <span className="label">{type === 'credit' ? 'Current balance owed' : 'Current balance'}</span>
        <input className="input" inputMode="decimal" value={starting} onChange={(e) => setStarting(e.target.value)} placeholder="0.00" />
        <div className="hint">
          {type === 'credit'
            ? 'What you owe right now (before the transactions you are about to log). New charges add to it; payments subtract.'
            : 'Your balance before the transactions you are about to log.'}
        </div>
      </label>
      {type === 'credit' && (
        <>
          <label className="field">
            <span className="label">Credit limit</span>
            <input className="input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="e.g. 3000" />
          </label>
          <div className="input-row">
            <label className="field">
              <span className="label">Statement closes (day)</span>
              <input className="input" inputMode="numeric" value={statementDay} onChange={(e) => setStatementDay(e.target.value)} placeholder="1–31" />
            </label>
            <label className="field">
              <span className="label">Payment due (day)</span>
              <input className="input" inputMode="numeric" value={dueDay} onChange={(e) => setDueDay(e.target.value)} placeholder="1–31" />
            </label>
          </div>
          <label className="field">
            <span className="label">APR % (optional)</span>
            <input className="input" inputMode="decimal" value={apr} onChange={(e) => setApr(e.target.value)} placeholder="e.g. 24.99" />
            <div className="hint">Both days are printed on your statement and shown in your card's app.</div>
          </label>
        </>
      )}
      <div className="stack">
        <button className="btn primary block" disabled={!valid} onClick={save}>
          {editing ? 'Save' : 'Add'}
        </button>
        {editing && account?.archived && (
          <button
            className="btn block"
            onClick={async () => {
              await db.accounts.update(account.id, { archived: false });
              showToast('Account restored');
              onClose();
            }}
          >
            Restore account
          </button>
        )}
        {editing && !account?.archived && (
          <button className="btn danger block" onClick={remove}>
            <Icon name="trash" size={18} /> {type === 'credit' ? 'Remove card' : 'Remove account'}
          </button>
        )}
      </div>
    </Sheet>
  );
}

export function RecurringSheet({ rec, preset, onClose }: { rec?: Recurring; preset?: Partial<Recurring>; onClose: () => void }) {
  const { categories, accounts, today } = useData();
  const { showToast } = useUI();
  const init = { ...preset, ...rec };
  const editing = !!rec;
  const [type, setType] = useState<'expense' | 'income'>(init.type ?? 'expense');
  const [description, setDescription] = useState(init.description ?? '');
  const [amount, setAmount] = useState(init.amount ? centsToInput(init.amount) : '');
  const [categoryId, setCategoryId] = useState(init.categoryId ?? '');
  const [accountId, setAccountId] = useState(init.accountId ?? accounts.find((a) => !a.archived)?.id ?? '');
  const [frequency, setFrequency] = useState<Frequency>(init.frequency ?? 'monthly');
  const [nextDate, setNextDate] = useState(init.nextDate ?? today);
  const [active, setActive] = useState(init.active ?? true);

  const cents = parseAmount(amount);
  const valid = description.trim() && cents && cents > 0 && categoryId && accountId && nextDate;

  async function save() {
    if (!valid || !cents) return;
    await saveRecurring({
      id: rec?.id,
      description: description.trim(),
      amount: Math.abs(cents),
      type,
      categoryId,
      accountId,
      frequency,
      nextDate,
      anchorDay: nextDate !== rec?.nextDate ? Number(nextDate.slice(8, 10)) : rec?.anchorDay,
      active,
    });
    showToast(editing ? 'Saved' : 'Recurring item added');
    onClose();
  }

  return (
    <Sheet title={editing ? 'Edit recurring' : 'New recurring'} onClose={onClose}>
      <div className="segmented" style={{ marginBottom: 14 }}>
        <button aria-pressed={type === 'expense'} onClick={() => { setType('expense'); setCategoryId(''); }}>
          Bill / subscription
        </button>
        <button aria-pressed={type === 'income'} onClick={() => { setType('income'); setCategoryId(''); }}>
          Income
        </button>
      </div>
      <label className="field">
        <span className="label">Name</span>
        <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Rent, Spotify, Paycheck" autoCapitalize="words" />
      </label>
      <div className="input-row">
        <label className="field">
          <span className="label">Amount</span>
          <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
        </label>
        <label className="field">
          <span className="label">Repeats</span>
          <select className="input" value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
            {(Object.keys(FREQ_LABEL) as Frequency[]).map((f) => (
              <option key={f} value={f}>
                {FREQ_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span className="label">Category</span>
        <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">Choose…</option>
          {categories
            .filter((c) => c.kind === type && (!c.archived || c.id === categoryId))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.emoji} {c.name}
              </option>
            ))}
        </select>
      </label>
      <div className="input-row">
        <label className="field">
          <span className="label">{type === 'income' ? 'Into' : 'Paid with'}</span>
          <select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts
              .filter((a) => !a.archived || a.id === accountId)
              .map((a) => (
                <option key={a.id} value={a.id}>
                  {accountLabel(a)}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          <span className="label">Next date</span>
          <input className="input" type="date" value={nextDate} onChange={(e) => setNextDate(e.target.value)} />
        </label>
      </div>
      <Toggle label="Active" hint="Posts automatically on its date when you open the app" checked={active} onChange={setActive} />
      <div className="stack">
        <button className="btn primary block" disabled={!valid} onClick={save}>
          Save
        </button>
        {editing && (
          <button
            className="btn danger block"
            onClick={async () => {
              await deleteRecurring(rec!.id);
              showToast('Recurring item deleted', { label: 'Undo', run: () => db.recurring.put(rec!) });
              onClose();
            }}
          >
            <Icon name="trash" size={18} /> Delete
          </button>
        )}
      </div>
    </Sheet>
  );
}

const SCORE_SOURCES = ['FICO 8', 'VantageScore 3.0', 'Credit Karma', 'Experian', 'Equifax', 'TransUnion', 'Bank / card app'];

export function ScoreSheet({ score, onClose }: { score?: CreditScore; onClose: () => void }) {
  const { today, scores } = useData();
  const { showToast } = useUI();
  const last = scores[scores.length - 1];
  const [value, setValue] = useState(score ? String(score.score) : '');
  const [date, setDate] = useState(score?.date ?? today);
  const [source, setSource] = useState(score?.source ?? last?.source ?? '');
  const [note, setNote] = useState(score?.note ?? '');
  const n = parseInt(value, 10);
  const valid = n >= 300 && n <= 900 && !!date;

  return (
    <Sheet title={score ? 'Edit score' : 'Log credit score'} onClose={onClose}>
      <label className="amount-input">
        <input
          inputMode="numeric"
          placeholder="720"
          aria-label="Score"
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/\D/g, '').slice(0, 3))}
          style={{ width: '4ch', textAlign: 'center' }}
          autoFocus={!score}
        />
      </label>
      {valid && <div className="center" style={{ marginTop: -10, marginBottom: 14 }}>{scoreBand(n).label}</div>}
      <div className="input-row">
        <label className="field">
          <span className="label">Date</span>
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span className="label">Source</span>
          <input className="input" list="score-sources" value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. Credit Karma" />
          <datalist id="score-sources">
            {SCORE_SOURCES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
      </div>
      <div className="hint" style={{ margin: '-6px 2px 14px', fontSize: 12, color: 'var(--text-3)' }}>
        Log the same source each time. FICO and VantageScore differ by tens of points.
      </div>
      <label className="field">
        <span className="label">Note (optional)</span>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. after paying off Discover" />
      </label>
      <div className="stack">
        <button
          className="btn primary block"
          disabled={!valid}
          onClick={async () => {
            await saveScore({ id: score?.id, score: n, date, source: source.trim() || undefined, note: note.trim() || undefined });
            showToast('Score saved');
            onClose();
          }}
        >
          Save
        </button>
        {score && (
          <button
            className="btn danger block"
            onClick={async () => {
              await deleteScore(score.id);
              showToast('Score deleted', { label: 'Undo', run: () => db.scores.put(score) });
              onClose();
            }}
          >
            <Icon name="trash" size={18} /> Delete
          </button>
        )}
      </div>
    </Sheet>
  );
}
