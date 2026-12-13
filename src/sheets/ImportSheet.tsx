import { useMemo, useState } from 'react';
import { Sheet, Toggle, accountLabel } from '../components/ui';
import { Icon } from '../components/Icon';
import { useData, useUI } from '../state';
import { applyImport, restoreBackup } from '../db/db';
import { fmt } from '../lib/money';
import { shortDate } from '../lib/dates';
import { looksLikeCardPayment } from '../lib/classifier';
import {
  ARTIFACT_EXPORT_PROMPT,
  buildImportPlan,
  guessNegativeIsExpense,
  hasNegatives,
  parseImport,
  sourceAccountLabels,
  sourceCategoryLabels,
  untypedCount,
  type ParseResult,
  type ParsedImport,
} from '../lib/importer';
import type { BackupFile, Category } from '../lib/types';

const PREVIEW_LIMIT = 150;

export function ImportSheet({ onClose }: { onClose: () => void }) {
  const [draft, setDraft] = useState('');
  const [result, setResult] = useState<ParseResult | null>(null);
  const [fileName, setFileName] = useState('');

  function read(text: string, name = '') {
    setFileName(name);
    setResult(parseImport(text));
  }

  async function pasteClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) throw new Error('empty');
      setDraft(text);
      read(text);
    } catch {
      setResult({ kind: 'error', message: 'Couldn’t read the clipboard. Long-press the box below and choose Paste instead.' });
    }
  }

  const reset = () => {
    setResult(null);
    setDraft('');
    setFileName('');
  };

  if (result?.kind === 'rows') return <Review data={result.data} source={fileName} onBack={reset} onClose={onClose} />;
  if (result?.kind === 'backup') return <BackupFound backup={result.backup} onBack={reset} onClose={onClose} />;

  return (
    <Sheet title="Import data" onClose={onClose}>
      <p className="muted small lead">
        Bring in everything you’ve tracked so far. Paste it or pick a file. JSON from a Claude artifact, a spreadsheet, or a bank
        CSV all work, and you’ll check it before anything is saved.
      </p>

      <div className="btn-row" style={{ marginBottom: 10 }}>
        <button className="btn" onClick={pasteClipboard}>
          <Icon name="clipboard" size={18} /> Paste
        </button>
        <label className="btn">
          <Icon name="file" size={18} /> Choose file
          <input
            type="file"
            accept=".json,.csv,.tsv,.txt,application/json,text/csv,text/plain"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) read(await f.text(), f.name);
              e.target.value = '';
            }}
          />
        </label>
      </div>

      <textarea
        className="input mono"
        rows={5}
        placeholder="…or paste here"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text');
          if (text) {
            e.preventDefault();
            setDraft(text);
            read(text);
          }
        }}
      />
      {draft.trim() && (
        <button className="btn primary block" style={{ marginTop: 10 }} onClick={() => read(draft)}>
          Continue
        </button>
      )}
      {result?.kind === 'error' && (
        <div className="notice" data-level="serious" role="alert">
          <Icon name="alert" size={16} />
          <span>{result.message}</span>
        </div>
      )}

      <ArtifactHelp />

      <details className="help">
        <summary>
          <span className="help-icon" style={{ ['--cat' as string]: 'var(--c3)' }}>🏦</span>
          <span className="grow">From your bank or card</span>
          <Icon name="chevron-down" size={18} />
        </summary>
        <ol className="help-steps">
          <li>On your bank’s website, open the account’s activity and look for Download or Export.</li>
          <li>Choose CSV and the date range you want.</li>
          <li>Pick the file here (on iPhone it’s usually in Files → Downloads). Import one account per file, and re-importing the same file skips what’s already in.</li>
        </ol>
      </details>
    </Sheet>
  );
}

function ArtifactHelp() {
  const [copied, setCopied] = useState(false);
  return (
    <details className="help" open>
      <summary>
        <span className="help-icon" style={{ ['--cat' as string]: 'var(--c7)' }}>✨</span>
        <span className="grow">From your Claude artifact</span>
        <Icon name="chevron-down" size={18} />
      </summary>
      <ol className="help-steps">
        <li>Open the Claude chat where your old ledger artifact lives.</li>
        <li>
          Send it this message:
          <div className="prompt">
            <p>{ARTIFACT_EXPORT_PROMPT}</p>
            <button
              className="btn small"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(ARTIFACT_EXPORT_PROMPT);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  /* selection fallback: the text is selectable */
                }
              }}
            >
              <Icon name={copied ? 'check' : 'copy'} size={16} /> {copied ? 'Copied' : 'Copy message'}
            </button>
          </div>
        </li>
        <li>Tap the new Export data button in the artifact, come back here and tap Paste.</li>
      </ol>
      <p className="tiny faint" style={{ margin: '8px 0 0' }}>
        Any layout works: dates, amounts, categories, budgets and income are picked up automatically, and categories you made up get
        their own color.
      </p>
    </details>
  );
}

function BackupFound({ backup, onBack, onClose }: { backup: BackupFile; onBack: () => void; onClose: () => void }) {
  const { showToast } = useUI();
  const n = backup.data.transactions.length;
  return (
    <Sheet title="Ledger backup" onClose={onClose}>
      <div className="notice" data-level="info">
        <Icon name="info" size={16} />
        <span>
          This is a Ledger backup with {n} transactions{backup.exportedAt ? ` from ${shortDate(backup.exportedAt.slice(0, 10))} ${backup.exportedAt.slice(0, 4)}` : ''}.
          Restoring replaces everything currently on this device.
        </span>
      </div>
      <div className="btn-row" style={{ marginTop: 14 }}>
        <button className="btn" onClick={onBack}>
          Back
        </button>
        <button
          className="btn primary"
          onClick={async () => {
            if (!confirm(`Replace everything on this device with this backup (${n} transactions)?`)) return;
            await restoreBackup(backup);
            showToast(`Restored ${n} transactions`);
            onClose();
          }}
        >
          Restore backup
        </button>
      </div>
    </Sheet>
  );
}

function Review({ data, source, onBack, onClose }: { data: ParsedImport; source: string; onBack: () => void; onClose: () => void }) {
  const { accounts, categories, txs } = useData();
  const { showToast, navigate } = useUI();
  const active = accounts.filter((a) => !a.archived);
  const negatives = hasNegatives(data);
  const untyped = untypedCount(data);
  const accountLabels = useMemo(() => sourceAccountLabels(data), [data]);
  const hasPayments = data.rows.some((r) => looksLikeCardPayment(r.description));

  const [negativeIsExpense, setNegativeIsExpense] = useState(() => guessNegativeIsExpense(data));
  const [untypedAs, setUntypedAs] = useState<'out' | 'in'>('out');
  const [categoryMap, setCategoryMap] = useState<Record<string, string>>({});
  const [accountMap, setAccountMap] = useState<Record<string, string>>({});
  const [defaultAccountId, setDefaultAccountId] = useState(() =>
    data.format === 'csv'
      ? (active.find((a) => a.type === 'credit') ?? active.find((a) => a.type === 'checking') ?? active[0])?.id ?? ''
      : (active.find((a) => a.type === 'checking') ?? active[0])?.id ?? '',
  );
  const [payFromId, setPayFromId] = useState(() => active.find((a) => a.type === 'checking')?.id ?? '');
  const [skipCardPayments, setSkipCardPayments] = useState(true);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);

  const opts = { negativeIsExpense, untypedAs, categoryMap, accountMap, defaultAccountId, payFromId, skipCardPayments };
  const labels = useMemo(() => sourceCategoryLabels(data, opts), [data, negativeIsExpense, untypedAs]);
  const plan = useMemo(
    () => buildImportPlan(data, opts, { txs, categories, accounts }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, negativeIsExpense, untypedAs, categoryMap, accountMap, defaultAccountId, payFromId, skipCardPayments, txs, categories, accounts],
  );
  const catById = useMemo(() => new Map(plan.categories.map((c) => [c.id, c])), [plan]);
  const acctById = useMemo(() => new Map(plan.accounts.map((a) => [a.id, a])), [plan]);

  // Per-row category fixes on top of the plan.
  const finalTxs = plan.rows
    .map((p, i) => (p.status === 'ok' && overrides[i] !== undefined ? { ...p.tx, categoryId: overrides[i] || null } : p.tx))
    .filter((_, i) => plan.rows[i].status === 'ok');
  const usedCats = new Set(finalTxs.map((t) => t.categoryId));
  const newCats = plan.newCategories.filter((c) => usedCats.has(c.id) || c.budget);
  const uncategorized = finalTxs.filter((t) => t.type !== 'transfer' && !t.categoryId).length;
  const skipped = plan.rows.length - finalTxs.length;
  const dupes = plan.rows.filter((r) => r.status === 'duplicate').length;
  const first = data.rows.reduce((m, r) => (r.date < m ? r.date : m), data.rows[0].date);
  const last = data.rows.reduce((m, r) => (r.date > m ? r.date : m), data.rows[0].date);
  const spend = finalTxs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const income = finalTxs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);

  async function doImport() {
    setBusy(true);
    try {
      const undo = await applyImport({
        transactions: finalTxs,
        newCategories: newCats,
        newAccounts: plan.newAccounts,
        budgetUpdates: plan.budgetUpdates,
      });
      showToast(`Imported ${finalTxs.length} transactions`, { label: 'Undo', run: undo });
      onClose();
      navigate('home');
      window.scrollTo(0, 0);
    } catch (e) {
      setBusy(false);
      alert(`Import failed, nothing was saved: ${(e as Error).message}`);
    }
  }

  const year = (d: string) => d.slice(0, 4);
  const range =
    year(first) === year(last) ? `${shortDate(first)} – ${shortDate(last)} ${year(last)}` : `${shortDate(first)} ${year(first)} – ${shortDate(last)} ${year(last)}`;

  return (
    <Sheet title="Check your import" onClose={onClose}>
      <div className="import-summary">
        <div className="row between">
          <div>
            <div className="big num">{data.rows.length} transactions</div>
            <div className="small muted">
              {range}
              {source ? ` · ${source}` : ''}
            </div>
          </div>
          <button className="btn small" onClick={onBack}>
            Start over
          </button>
        </div>
        <div className="tiles two" style={{ marginTop: 12 }}>
          <div className="tile">
            <div className="label">Spending</div>
            <div className="value num">{fmt(spend)}</div>
          </div>
          <div className="tile">
            <div className="label">Income</div>
            <div className="value num">{fmt(income)}</div>
          </div>
        </div>
        {data.dropped > 0 && (
          <div className="small muted" style={{ marginTop: 8 }}>
            {data.dropped} record{data.dropped === 1 ? '' : 's'} without a date or amount left out.
          </div>
        )}
      </div>

      {untyped > 0 && negatives && (
        <div className="field">
          <span className="label">Negative amounts are</span>
          <Segmented
            value={negativeIsExpense ? 'out' : 'in'}
            onChange={(v) => setNegativeIsExpense(v === 'out')}
            options={[
              ['out', 'Spending'],
              ['in', 'Money in'],
            ]}
          />
          <div className="hint">Guessed from the data. Flip it if the totals above look backwards.</div>
        </div>
      )}
      {untyped > 0 && !negatives && (
        <div className="field">
          <span className="label">Entries without a type are</span>
          <Segmented
            value={untypedAs}
            onChange={(v) => setUntypedAs(v as 'out' | 'in')}
            options={[
              ['out', 'Spending'],
              ['in', 'Money in'],
            ]}
          />
          <div className="hint">Ones labeled income, salary, refund and so on are counted as money in either way.</div>
        </div>
      )}

      {data.rows.some((r) => !r.account) && (
        <label className="field">
          <span className="label">{data.format === 'csv' && !accountLabels.length ? 'This file is from' : 'Account for entries that don’t name one'}</span>
          <select className="input" value={defaultAccountId} onChange={(e) => setDefaultAccountId(e.target.value)}>
            {active.map((a) => (
              <option key={a.id} value={a.id}>
                {accountLabel(a)}
              </option>
            ))}
          </select>
        </label>
      )}

      {accountLabels.length > 0 && (
        <>
          <h4 className="group-title">Accounts</h4>
          <div className="map-list">
            {accountLabels.map((a) => {
              const target = plan.accountFor[a.key];
              const isNew = !accounts.some((x) => x.id === target);
              return (
                <div key={a.key} className="map-row">
                  <div className="grow">
                    <div className="ellipsis">{a.label}</div>
                    <div className="tiny muted">{a.count} entries</div>
                  </div>
                  <select
                    className="pill-select"
                    value={isNew ? 'new' : target}
                    onChange={(e) => setAccountMap((m) => ({ ...m, [a.key]: e.target.value }))}
                  >
                    <option value="new">New: {acctById.get(target)?.name ?? a.label} ({acctById.get(target)?.type ?? 'account'})</option>
                    {active.map((x) => (
                      <option key={x.id} value={x.id}>
                        {accountLabel(x)}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </>
      )}

      {hasPayments && (
        <>
          {plan.accounts.some((a) => a.type === 'credit') && (
            <label className="field">
              <span className="label">Card payments in a card’s history were paid from</span>
              <select className="input" value={payFromId} onChange={(e) => setPayFromId(e.target.value)}>
                <option value="">Skip them</option>
                {active
                  .filter((a) => a.type !== 'credit')
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {accountLabel(a)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <Toggle
            label="Skip card payments from the bank"
            hint="Paying a card isn’t spending: the purchases on the card already count."
            checked={skipCardPayments}
            onChange={setSkipCardPayments}
          />
        </>
      )}

      {labels.length > 0 && (
        <>
          <h4 className="group-title">Categories</h4>
          <div className="map-list">
            {labels.map((l) => {
              const target = plan.categoryFor[l.key];
              const cat = catById.get(target);
              const isNew = !categories.some((c) => c.id === target);
              const choices = categories.filter((c) => !c.archived && c.kind === (cat?.kind ?? l.kind));
              return (
                <div key={l.key} className="map-row">
                  <span className="cat-dot" style={{ ['--cat' as string]: `var(--${cat?.color ?? 'c0'})` }}>
                    {cat?.emoji ?? '❔'}
                  </span>
                  <div className="grow">
                    <div className="ellipsis">{l.label}</div>
                    <div className="tiny muted">
                      {l.count ? `${l.count} · ${fmt(l.total)}` : 'no entries'}
                      {l.budget ? ` · budget ${fmt(l.budget)}` : ''}
                    </div>
                  </div>
                  <select
                    className="pill-select"
                    value={isNew ? 'new' : target}
                    onChange={(e) => setCategoryMap((m) => ({ ...m, [l.key]: e.target.value }))}
                  >
                    <option value="new">New category</option>
                    {choices.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.emoji} {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </>
      )}

      <h4 className="group-title">
        Preview
        <span className="tiny muted" style={{ fontWeight: 500 }}>
          {skipped ? `${skipped} skipped${dupes ? ` (${dupes} already in Ledger)` : ''}` : ''}
          {uncategorized ? `${skipped ? ' · ' : ''}${uncategorized} need a category` : ''}
        </span>
      </h4>
      <div className="preview">
        {plan.rows.slice(0, PREVIEW_LIMIT).map((p, i) => {
          const tx = p.status === 'ok' && overrides[i] !== undefined ? { ...p.tx, categoryId: overrides[i] || null } : p.tx;
          const cat = tx.categoryId ? catById.get(tx.categoryId) : undefined;
          const kind = tx.type === 'income' ? 'income' : 'expense';
          return (
            <div key={i} className={`preview-row ${p.status !== 'ok' ? 'skip' : ''}`}>
              <div className="grow">
                <div className="ellipsis">{p.row.description}</div>
                <div className="tiny muted">
                  {shortDate(p.row.date)} {p.row.date.slice(0, 4)}
                  {tx.type === 'transfer' && ` · ${acctById.get(tx.accountId)?.name} → ${acctById.get(tx.toAccountId ?? '')?.name}`}
                  {p.status === 'duplicate' && ' · already in Ledger'}
                  {p.status === 'card-payment-skipped' && ' · card payment, skipped'}
                </div>
              </div>
              <div className="preview-right">
                <span className={`num amt ${tx.type === 'income' ? 'pos' : ''}`}>
                  {tx.type === 'expense' ? '−' : tx.type === 'income' ? '+' : ''}
                  {fmt(tx.amount)}
                </span>
                {p.status === 'ok' && tx.type !== 'transfer' && (
                  <CategoryPill
                    value={tx.categoryId}
                    category={cat}
                    choices={plan.categories.filter((c) => c.kind === kind && !c.archived && (categories.some((x) => x.id === c.id) || usedCats.has(c.id) || c.id === tx.categoryId))}
                    onChange={(id) => setOverrides((o) => ({ ...o, [i]: id }))}
                  />
                )}
              </div>
            </div>
          );
        })}
        {plan.rows.length > PREVIEW_LIMIT && <div className="small muted center" style={{ padding: 10 }}>…and {plan.rows.length - PREVIEW_LIMIT} more</div>}
      </div>

      <div className="sheet-footer">
        <div className="tiny muted center" style={{ marginBottom: 8 }}>
          {[
            newCats.length && `${newCats.length} new categor${newCats.length === 1 ? 'y' : 'ies'}`,
            plan.newAccounts.length && `${plan.newAccounts.length} new account${plan.newAccounts.length === 1 ? '' : 's'}`,
            plan.budgetUpdates.length && `${plan.budgetUpdates.length} budget${plan.budgetUpdates.length === 1 ? '' : 's'}`,
          ]
            .filter(Boolean)
            .join(' · ') || 'You can undo right after'}
        </div>
        <button className="btn primary block" disabled={!finalTxs.length || busy} onClick={doImport}>
          {finalTxs.length ? `Import ${finalTxs.length} transaction${finalTxs.length === 1 ? '' : 's'}` : 'Nothing new to import'}
        </button>
      </div>
    </Sheet>
  );
}

function Segmented({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="segmented">
      {options.map(([v, label]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

function CategoryPill({
  value,
  category,
  choices,
  onChange,
}: {
  value: string | null;
  category: Category | undefined;
  choices: Category[];
  onChange: (id: string) => void;
}) {
  return (
    <label className="cat-pill" style={{ ['--cat' as string]: `var(--${category?.color ?? 'c0'})` }} data-empty={!category || undefined}>
      <span className="ellipsis">{category ? `${category.emoji} ${category.name}` : 'Pick category'}</span>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-label="Category">
        <option value="">Uncategorized</option>
        {choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.emoji} {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}
