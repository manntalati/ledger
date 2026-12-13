import { useEffect, useMemo, useState } from 'react';
import { useData, useUI } from '../state';
import { CatAvatar, Empty, SectionTitle, TopBar } from '../components/ui';
import { Icon } from '../components/Icon';
import { fmt, fmt0, parseAmount, centsToInput } from '../lib/money';
import { accountBalances } from '../lib/credit';
import { FREQ_LABEL, monthlyEquivalent } from '../lib/recurring';
import { analyzeMonth } from '../lib/insights';
import { shortDate } from '../lib/dates';
import { db, exportBackup, restoreBackup, validateBackup, setSetting, wipeAll } from '../db/db';
import { toCSV } from '../lib/csv';
import { isStandalone, requestPersistence, saveFile } from '../pwa';
import type { Category } from '../lib/types';

export function Settings({ sub }: { sub?: string }) {
  switch (sub) {
    case 'categories':
      return <CategoriesPage />;
    case 'budgets':
      return <BudgetsPage />;
    case 'accounts':
      return <AccountsPage />;
    case 'recurring':
      return <RecurringPage />;
    case 'data':
      return <DataPage />;
    default:
      return <SettingsHome />;
  }
}

function NavRow({ icon, title, subtitle, onClick }: { icon: string; title: string; subtitle?: string; onClick: () => void }) {
  return (
    <button className="list-item" onClick={onClick}>
      <span className="avatar">
        <Icon name={icon} size={19} />
      </span>
      <span className="grow">
        <div className="title">{title}</div>
        {subtitle && <div className="subtitle">{subtitle}</div>}
      </span>
      <span className="chevron">
        <Icon name="right" size={18} />
      </span>
    </button>
  );
}

function SettingsHome() {
  const { categories, accounts, recurring, settings } = useData();
  const { navigate, openSheet } = useUI();
  const theme = (settings.theme as string) || 'system';
  const budgets = categories.filter((c) => c.budget && !c.archived);
  return (
    <div>
      <TopBar title="Settings" back="home" />
      <div className="card flush">
        <NavRow icon="tag" title="Categories" subtitle={`${categories.filter((c) => !c.archived).length} active · create, rename, keywords`} onClick={() => navigate('settings/categories')} />
        <NavRow
          icon="target"
          title="Budgets"
          subtitle={budgets.length ? `${fmt0(budgets.reduce((s, c) => s + (c.budget ?? 0), 0))}/mo across ${budgets.length} categories` : 'Not set'}
          onClick={() => navigate('settings/budgets')}
        />
        <NavRow icon="wallet" title="Accounts & cards" subtitle={`${accounts.filter((a) => !a.archived).length} accounts`} onClick={() => navigate('settings/accounts')} />
        <NavRow icon="repeat" title="Recurring" subtitle={`${recurring.filter((r) => r.active).length} active`} onClick={() => navigate('settings/recurring')} />
      </div>
      <div className="card flush">
        <NavRow icon="upload" title="Import data" subtitle="From your Claude artifact, a spreadsheet or a bank CSV" onClick={() => openSheet({ kind: 'import' })} />
        <NavRow icon="download" title="Backup & data" subtitle="Back up, restore, export to CSV" onClick={() => navigate('settings/data')} />
      </div>

      <SectionTitle title="Appearance" />
      <div className="card">
        <div className="segmented">
          {['system', 'light', 'dark'].map((t) => (
            <button key={t} aria-pressed={theme === t} onClick={() => setSetting('theme', t)}>
              {t[0].toUpperCase() + t.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <SectionTitle title="Install on your phone" />
      <div className="card small">
        {isStandalone() ? (
          <div>✅ Running as an installed app. It works offline, and your data is stored on this device.</div>
        ) : (
          <>
            <div style={{ marginBottom: 6 }}>
              <b>iPhone:</b> open this page in <b>Safari</b>, tap the Share button, then <b>Add to Home Screen</b>.
            </div>
            <div>
              <b>Android:</b> open in <b>Chrome</b>, tap ⋮, then <b>Install app</b>.
            </div>
            <div className="muted" style={{ marginTop: 8 }}>
              Your data lives in the browser that installed the app, so always open Ledger from the home-screen icon.
            </div>
          </>
        )}
      </div>
      <div className="center tiny faint" style={{ marginTop: 18 }}>
        Ledger · data stays on this device · v{__APP_VERSION__}
      </div>
    </div>
  );
}

function CategoriesPage() {
  const { categories, txs } = useData();
  const { openSheet } = useUI();
  const [showArchived, setShowArchived] = useState(false);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of txs) if (t.categoryId) m.set(t.categoryId, (m.get(t.categoryId) ?? 0) + 1);
    return m;
  }, [txs]);
  const list = (kind: 'expense' | 'income') =>
    categories
      .filter((c) => c.kind === kind && (showArchived || !c.archived))
      .map((c) => (
        <button key={c.id} className="list-item" onClick={() => openSheet({ kind: 'category', category: c })}>
          <CatAvatar category={c} />
          <span className="grow">
            <div className="title ellipsis">
              {c.name}
              {c.archived ? <span className="faint"> · archived</span> : null}
            </div>
            <div className="subtitle ellipsis">
              {[
                c.kind === 'expense' ? (c.essential ? 'Need' : 'Want') : null,
                c.budget ? `${fmt0(c.budget)}/mo` : null,
                `${counts.get(c.id) ?? 0} transactions`,
                c.keywords?.length ? `${c.keywords.length} keywords` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </span>
          <span className="chevron">
            <Icon name="right" size={18} />
          </span>
        </button>
      ));
  return (
    <div>
      <TopBar
        title="Categories"
        back="settings"
        right={
          <button className="icon-btn" aria-label="New category" onClick={() => openSheet({ kind: 'category' })}>
            <Icon name="plus" size={24} />
          </button>
        }
      />
      <SectionTitle title="Spending" action={{ label: '+ New', onClick: () => openSheet({ kind: 'category', categoryKind: 'expense' }) }} />
      <div className="card flush">{list('expense')}</div>
      <SectionTitle title="Income" action={{ label: '+ New', onClick: () => openSheet({ kind: 'category', categoryKind: 'income' }) }} />
      <div className="card flush">{list('income')}</div>
      {categories.some((c) => c.archived) && (
        <button className="btn block" onClick={() => setShowArchived((s) => !s)}>
          {showArchived ? 'Hide archived' : 'Show archived'}
        </button>
      )}
    </div>
  );
}

function BudgetsPage() {
  const { categories, txs, today, recurring } = useData();
  const { showToast } = useUI();
  const expense = categories.filter((c) => c.kind === 'expense' && !c.archived);
  // Averages from the last 3 full months, to suggest sensible budgets.
  const avgs = useMemo(() => {
    const m = new Map<string, number>();
    const a = analyzeMonth({ txs, categories, recurring, month: today.slice(0, 7), today });
    for (const s of a.categories) if (s.avg) m.set(s.category.id, s.avg);
    return m;
  }, [txs, categories, recurring, today]);
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(expense.map((c) => [c.id, c.budget ? centsToInput(c.budget) : ''])),
  );
  const total = expense.reduce((s, c) => s + (parseAmount(draft[c.id] ?? '') ?? 0), 0);

  async function commit(c: Category, value: string) {
    const cents = value.trim() ? parseAmount(value) : null;
    if (cents != null && cents < 0) return;
    if ((cents ?? null) === (c.budget ?? null)) return;
    await db.categories.update(c.id, { budget: cents && cents > 0 ? cents : null });
  }

  async function useAverages() {
    const next = { ...draft };
    let n = 0;
    for (const c of expense) {
      const avg = avgs.get(c.id);
      if (!avg || (draft[c.id] ?? '').trim()) continue;
      const rounded = Math.ceil(avg / 1000) * 1000; // round up to $10
      next[c.id] = centsToInput(rounded);
      await db.categories.update(c.id, { budget: rounded });
      n++;
    }
    setDraft(next);
    showToast(n ? `Filled ${n} budgets from your averages` : 'No empty categories with history');
  }

  return (
    <div>
      <TopBar title="Budgets" back="settings" />
      <div className="card">
        <div className="hero-label">Total monthly budget</div>
        <div className="hero-value" style={{ fontSize: 40 }}>
          {fmt0(total)}
        </div>
        <div className="small muted">Leave a category blank for no budget. Changes save as you go.</div>
        {avgs.size > 0 && (
          <button className="btn small" style={{ marginTop: 10 }} onClick={useAverages}>
            <Icon name="sparkle" size={16} /> Fill blanks from my 3-month averages
          </button>
        )}
      </div>
      <div className="card flush">
        {expense.map((c) => (
          <div key={c.id} className="list-item">
            <CatAvatar category={c} />
            <span className="grow">
              <div className="title ellipsis">{c.name}</div>
              <div className="subtitle">{avgs.get(c.id) ? `usually ${fmt0(avgs.get(c.id)!)}/mo` : c.essential ? 'Need' : 'Want'}</div>
            </span>
            <input
              className="input num"
              style={{ width: 110, height: 40, textAlign: 'right' }}
              inputMode="decimal"
              placeholder="—"
              aria-label={`${c.name} budget`}
              value={draft[c.id] ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, [c.id]: e.target.value }))}
              onBlur={(e) => commit(c, e.target.value)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function AccountsPage() {
  const { accounts, txs } = useData();
  const { openSheet } = useUI();
  const balances = useMemo(() => accountBalances(accounts, txs), [accounts, txs]);
  return (
    <div>
      <TopBar
        title="Accounts"
        back="settings"
        right={
          <button className="icon-btn" aria-label="Add account" onClick={() => openSheet({ kind: 'account' })}>
            <Icon name="plus" size={24} />
          </button>
        }
      />
      <div className="card flush">
        {accounts.map((a) => {
          const b = balances.get(a.id) ?? 0;
          return (
            <button key={a.id} className="list-item" onClick={() => openSheet({ kind: 'account', account: a })}>
              <span className="avatar">{a.type === 'credit' ? '💳' : a.type === 'cash' ? '💵' : a.type === 'savings' ? '🐷' : '🏦'}</span>
              <span className="grow">
                <div className="title ellipsis">
                  {a.name}
                  {a.archived ? <span className="faint"> · archived</span> : null}
                </div>
                <div className="subtitle">
                  {a.type === 'credit'
                    ? `Credit card${a.creditLimit ? ` · ${fmt0(a.creditLimit)} limit` : ''}`
                    : a.type[0].toUpperCase() + a.type.slice(1)}
                </div>
              </span>
              <span className={`amount num ${a.type !== 'credit' && b < 0 ? 'neg' : ''}`}>
                {a.type === 'credit' ? `${fmt(b)} owed` : fmt(b)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="btn-row">
        <button className="btn" onClick={() => openSheet({ kind: 'account', accountType: 'credit' })}>
          + Credit card
        </button>
        <button className="btn" onClick={() => openSheet({ kind: 'account', accountType: 'checking' })}>
          + Bank / cash
        </button>
      </div>
      <p className="small muted" style={{ margin: '14px 4px' }}>
        Balances = the starting balance you entered + everything logged since. To reconcile, edit the account's starting balance.
      </p>
    </div>
  );
}

function RecurringPage() {
  const { recurring, catMap, accMap } = useData();
  const { openSheet } = useUI();
  const sorted = [...recurring].sort((a, b) => Number(b.active) - Number(a.active) || (a.nextDate < b.nextDate ? -1 : 1));
  const monthly = recurring.filter((r) => r.active && r.type === 'expense').reduce((s, r) => s + monthlyEquivalent(r), 0);
  return (
    <div>
      <TopBar
        title="Recurring"
        back="settings"
        right={
          <button className="icon-btn" aria-label="New recurring" onClick={() => openSheet({ kind: 'recurring' })}>
            <Icon name="plus" size={24} />
          </button>
        }
      />
      {recurring.length ? (
        <>
          <div className="card row between">
            <span className="muted">Fixed costs per month</span>
            <b className="num">{fmt0(monthly)}</b>
          </div>
          <div className="card flush">
            {sorted.map((r) => (
              <button key={r.id} className="list-item" onClick={() => openSheet({ kind: 'recurring', rec: r })} style={{ opacity: r.active ? 1 : 0.5 }}>
                <CatAvatar category={catMap.get(r.categoryId)} />
                <span className="grow">
                  <div className="title ellipsis">{r.description}</div>
                  <div className="subtitle ellipsis">
                    {FREQ_LABEL[r.frequency]} · {r.active ? `next ${shortDate(r.nextDate)}` : 'paused'} · {accMap.get(r.accountId)?.name}
                  </div>
                </span>
                <span className={`amount num ${r.type === 'income' ? 'pos' : ''}`}>
                  {r.type === 'income' ? '+' : ''}
                  {fmt(r.amount)}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <Empty emoji="🔁" title="Nothing recurring yet">
          Add rent, phone, subscriptions and paychecks. They post themselves on schedule.
        </Empty>
      )}
      <button className="btn primary block" onClick={() => openSheet({ kind: 'recurring' })}>
        + Add recurring item
      </button>
    </div>
  );
}

function DataPage() {
  const { txs, categories, accounts, settings, today } = useData();
  const { showToast } = useUI();
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [usage, setUsage] = useState<string>('');

  useEffect(() => {
    requestPersistence().then(setPersisted);
    navigator.storage?.estimate?.().then((e) => {
      if (e.usage != null) setUsage(`${(e.usage / 1024 / 1024).toFixed(1)} MB used`);
    });
  }, []);

  async function backup() {
    const b = await exportBackup();
    const res = await saveFile(`ledger-backup-${today}.json`, JSON.stringify(b), 'application/json');
    if (res !== 'cancelled') {
      await setSetting('lastBackupAt', new Date().toISOString());
      showToast('Backup saved');
    }
  }

  async function restore(file: File) {
    try {
      const parsed = JSON.parse(await file.text());
      if (!validateBackup(parsed)) throw new Error('Not a Ledger backup file');
      const n = parsed.data.transactions.length;
      if (!confirm(`Replace everything on this device with this backup (${n} transactions from ${parsed.exportedAt.slice(0, 10)})?`)) return;
      await restoreBackup(parsed);
      showToast(`Restored ${n} transactions`);
    } catch (e) {
      alert(`Couldn't restore: ${(e as Error).message}`);
    }
  }

  async function exportCsv() {
    await saveFile(`ledger-${today}.csv`, toCSV(txs, categories, accounts), 'text/csv');
  }

  async function erase() {
    if (!confirm('Erase ALL transactions, categories, accounts and settings on this device?')) return;
    if (!confirm('This cannot be undone. Did you save a backup? Tap OK to erase everything.')) return;
    await wipeAll();
    location.reload();
  }

  const last = settings.lastBackupAt as string | undefined;
  const firstTx = txs.reduce<string | null>((m, t) => (!m || t.date < m ? t.date : m), null);

  return (
    <div>
      <TopBar title="Backup & data" back="settings" />
      <div className="card">
        <div className="kv">
          <span className="k">Transactions</span>
          <span className="num">{txs.length}</span>
        </div>
        {firstTx && (
          <div className="kv">
            <span className="k">Tracking since</span>
            <span>{shortDate(firstTx)} {firstTx.slice(0, 4)}</span>
          </div>
        )}
        <div className="kv">
          <span className="k">Last backup</span>
          <span>{last ? `${shortDate(last.slice(0, 10))} ${last.slice(0, 4)}` : 'Never'}</span>
        </div>
        <div className="kv">
          <span className="k">Storage</span>
          <span>{persisted ? 'Persistent ✓' : persisted === false ? 'Best-effort' : '–'}{usage ? ` · ${usage}` : ''}</span>
        </div>
      </div>
      <p className="small muted" style={{ margin: '0 4px 12px' }}>
        Your data is stored only on this device, in the app's storage. Save a backup every couple of weeks (to Files / iCloud Drive / Google
        Drive) so a lost phone or a cleared browser doesn't lose your history.
      </p>
      <div className="stack">
        <button className="btn primary block" onClick={backup}>
          <Icon name="download" size={18} /> Save backup
        </button>
        <label className="btn block">
          <Icon name="upload" size={18} /> Restore from backup
          <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
        </label>
        <button className="btn block" onClick={exportCsv} disabled={!txs.length}>
          <Icon name="file" size={18} /> Export CSV (spreadsheet)
        </button>
      </div>
      <SectionTitle title="Danger zone" />
      <button className="btn danger block" onClick={erase}>
        <Icon name="trash" size={18} /> Erase all data
      </button>
    </div>
  );
}
