import { useMemo, useState } from 'react';
import { useData, useUI } from '../state';
import { Empty, MonthSwitcher, SettingsButton, TopBar, TxGroups } from '../components/ui';
import { Icon } from '../components/Icon';
import { fmt } from '../lib/money';

export function Activity() {
  const { txs, categories, accounts, catMap } = useData();
  const { month, activityFilter: f, setActivityFilter, openSheet } = useUI();
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();

  const filtered = useMemo(() => {
    return txs.filter((t) => {
      if (!query && !t.date.startsWith(month)) return false;
      if (f.type && t.type !== f.type) return false;
      if (f.accountId && t.accountId !== f.accountId && t.toAccountId !== f.accountId) return false;
      if (f.categoryId) {
        if (f.categoryId === 'uncategorized') {
          if (t.type === 'transfer' || (t.categoryId && catMap.has(t.categoryId))) return false;
        } else if (t.categoryId !== f.categoryId) return false;
      }
      if (query) {
        const cat = t.categoryId ? catMap.get(t.categoryId)?.name ?? '' : '';
        const hay = `${t.description} ${t.note ?? ''} ${cat} ${(t.amount / 100).toFixed(2)}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [txs, month, f, query, catMap]);

  const spent = filtered.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const income = filtered.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const typeChip = (label: string, type?: 'expense' | 'income' | 'transfer') => (
    <button className="chip" aria-pressed={f.type === type} onClick={() => setActivityFilter({ ...f, type })}>
      {label}
    </button>
  );

  return (
    <div>
      <TopBar
        title="Activity"
        right={
          <>
            <button className="icon-btn" aria-label="Import data" onClick={() => openSheet({ kind: 'import' })}>
              <Icon name="upload" size={21} />
            </button>
            <SettingsButton />
          </>
        }
      />
      <div className="search">
        <Icon name="search" size={18} />
        <input className="input" type="search" placeholder="Search all transactions" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="chips">
        {typeChip('All')}
        {typeChip('Spending', 'expense')}
        {typeChip('Income', 'income')}
        {typeChip('Transfers', 'transfer')}
        <select
          className="chip"
          aria-pressed={!!f.categoryId}
          value={f.categoryId ?? ''}
          onChange={(e) => setActivityFilter({ ...f, categoryId: e.target.value || undefined })}
          style={{ appearance: 'none', paddingRight: 12 }}
        >
          <option value="">All categories</option>
          <option value="uncategorized">❔ Uncategorized</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.emoji} {c.name}
              {c.archived ? ' (archived)' : ''}
            </option>
          ))}
        </select>
        <select
          className="chip"
          aria-pressed={!!f.accountId}
          value={f.accountId ?? ''}
          onChange={(e) => setActivityFilter({ ...f, accountId: e.target.value || undefined })}
          style={{ appearance: 'none', paddingRight: 12 }}
        >
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </div>
      {query ? <div className="small muted" style={{ margin: '0 4px 10px' }}>Searching all months</div> : <MonthSwitcher />}
      <div className="row between small muted" style={{ margin: '0 4px' }}>
        <span>
          {filtered.length} transaction{filtered.length === 1 ? '' : 's'}
        </span>
        <span className="num">
          {spent > 0 && <>−{fmt(spent)}</>}
          {spent > 0 && income > 0 && ' · '}
          {income > 0 && <span className="pos">+{fmt(income)}</span>}
        </span>
      </div>
      {filtered.length ? (
        <TxGroups txs={filtered} />
      ) : (
        <Empty emoji="🧾" title={txs.length ? 'Nothing matches' : 'No transactions yet'}>
          {txs.length ? 'Try another month or clear the filters.' : 'Tap + to add your first one.'}
          {(f.type || f.categoryId || f.accountId) && (
            <div>
              <button className="btn small" style={{ marginTop: 12 }} onClick={() => setActivityFilter({})}>
                Clear filters
              </button>
            </div>
          )}
        </Empty>
      )}
    </div>
  );
}
