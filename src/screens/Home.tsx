import { useMemo } from 'react';
import { useData, useUI } from '../state';
import { analyzeMonth } from '../lib/insights';
import { cardStatuses, creditActions } from '../lib/credit';
import { fmt, fmt0, pct } from '../lib/money';
import { daysBetween, monthLabel, shortDate, addDays, monthRange } from '../lib/dates';
import { occurrencesBetween } from '../lib/recurring';
import { AlertRow, Meter, MonthSwitcher, SectionTitle, SettingsButton, TopBar, TxRow, Status, CatAvatar } from '../components/ui';
import { ShareBar, type ShareDatum } from '../components/Charts';
import { Icon } from '../components/Icon';
import { isStandalone } from '../pwa';

export function Home() {
  const { txs, categories, recurring, today, accounts, scores, settings, catMap } = useData();
  const { month, openSheet, navigate, setActivityFilter } = useUI();

  const a = useMemo(() => analyzeMonth({ txs, categories, recurring, month, today }), [txs, categories, recurring, month, today]);
  const cards = useMemo(() => cardStatuses(accounts, txs, today), [accounts, txs, today]);
  const creditTodo = useMemo(
    () => creditActions(cards, scores, today).filter((x) => x.level === 'critical' || x.level === 'serious'),
    [cards, scores, today],
  );

  const recent = useMemo(
    () => [...txs].sort((x, y) => (x.date === y.date ? y.createdAt - x.createdAt : x.date < y.date ? 1 : -1)).slice(0, 6),
    [txs],
  );

  const upcoming = useMemo(() => {
    const until = addDays(today, 14);
    const items: { date: string; title: string; amount: number; emoji: string; key: string; income?: boolean }[] = [];
    for (const r of recurring) {
      if (!r.active) continue;
      for (const d of occurrencesBetween(r, today, until)) {
        items.push({ key: r.id + d, date: d, title: r.description, amount: r.amount, emoji: catMap.get(r.categoryId)?.emoji ?? '↻', income: r.type === 'income' });
      }
    }
    for (const c of cards) {
      if (c.nextDue && c.daysToDue != null && c.daysToDue <= 14 && c.owed > 0)
        items.push({ key: 'due' + c.account.id, date: c.nextDue, title: `${c.account.name} payment due`, amount: c.owed, emoji: '💳' });
    }
    return items.sort((x, y) => (x.date < y.date ? -1 : 1)).slice(0, 6);
  }, [recurring, cards, today, catMap]);

  const share: ShareDatum[] = useMemo(() => {
    const top = a.categories.filter((s) => s.spent > 0).slice(0, 5);
    const rest = a.spent - top.reduce((s, x) => s + x.spent, 0);
    const out: ShareDatum[] = top.map((s) => ({
      key: s.category.id,
      name: s.category.name,
      emoji: s.category.emoji,
      color: `var(--${s.category.color})`,
      value: s.spent,
    }));
    if (rest > 0) out.push({ key: 'other', name: 'Everything else', color: 'var(--c0)', value: rest });
    return out;
  }, [a]);

  const budgeted = a.categories.filter((s) => s.budget != null);
  const lastBackup = settings.lastBackupAt as string | undefined;
  const needsBackup = txs.length >= 20 && (!lastBackup || daysBetween(lastBackup.slice(0, 10), today) > 14);
  const { end } = monthRange(month);
  const delta = a.avgSpent ? (a.projected - a.avgSpent) / a.avgSpent : null;

  if (txs.length === 0) return <Welcome />;

  return (
    <div>
      <TopBar title="Ledger" right={<SettingsButton />} />
      <MonthSwitcher />

      <div className="card hero">
        <div className="hero-label">{a.isCurrent ? `Spent so far in ${monthLabel(month, true).split(' ')[0]}` : `Spent in ${monthLabel(month, true)}`}</div>
        <div className="hero-value">{fmt0(a.spent)}</div>
        {a.totalBudget > 0 && (
          <div style={{ margin: '10px 0 8px' }}>
            <Meter
              value={a.spent}
              max={a.totalBudget}
              level={a.spent > a.totalBudget ? 'critical' : a.projected > a.totalBudget && a.isCurrent ? 'warning' : 'accent'}
              label="Spent vs budget"
            />
            <div className="row between small muted" style={{ marginTop: 6 }}>
              <span>of {fmt0(a.totalBudget)} budgeted</span>
              <span>
                {a.spent <= a.totalBudget ? `${fmt0(a.totalBudget - a.spent)} left` : `${fmt0(a.spent - a.totalBudget)} over`}
              </span>
            </div>
          </div>
        )}
        {a.isCurrent && a.projectionReliable && a.spent > 0 && (
          <div className="hero-sub row" style={{ marginTop: 6, flexWrap: 'wrap', gap: 6 }}>
            <span>
              On pace for <b style={{ color: 'var(--text)' }}>{fmt0(a.projected)}</b> by {shortDate(end)}
            </span>
            {a.totalBudget > 0 &&
              (a.projected > a.totalBudget ? (
                <Status level="serious" label={`${fmt0(a.projected - a.totalBudget)} over`} />
              ) : (
                <Status level="good" label="Within budget" />
              ))}
          </div>
        )}
        <div className="tiles">
          <div className="tile">
            <div className="label">Income</div>
            <div className="value num pos">{fmt0(a.income)}</div>
          </div>
          <div className="tile">
            <div className="label">Net</div>
            <div className={`value num ${a.net < 0 ? 'neg' : ''}`}>
              {a.net < 0 ? '−' : ''}
              {fmt0(Math.abs(a.net))}
            </div>
          </div>
          <div className="tile">
            <div className="label">vs usual</div>
            <div className="value num">{delta == null ? '–' : `${delta > 0 ? '+' : ''}${Math.round(delta * 100)}%`}</div>
          </div>
        </div>
      </div>

      {(a.cuts.length > 0 || creditTodo.length > 0 || needsBackup || a.uncategorized > 0) && (
        <>
          <SectionTitle title="Needs attention" />
          <div className="card flush">
            {creditTodo.slice(0, 2).map((x) => (
              <AlertRow key={x.title} level={x.level} title={x.title} detail={x.detail} onClick={() => navigate('credit')} />
            ))}
            {a.cuts.slice(0, 3).map((c) => (
              <AlertRow key={c.category.id} level={c.severity} title={c.headline} detail={c.detail} onClick={() => navigate('insights')} />
            ))}
            {a.uncategorized > 0 && (
              <AlertRow
                level="info"
                title={`${fmt0(a.uncategorized)} is uncategorized`}
                detail="Tap to file those transactions so your breakdowns are accurate."
                onClick={() => {
                  setActivityFilter({ categoryId: 'uncategorized' });
                  navigate('activity');
                }}
              />
            )}
            {needsBackup && (
              <AlertRow
                level="info"
                title="Back up your data"
                detail={lastBackup ? `Last backup ${shortDate(lastBackup.slice(0, 10))}.` : 'Your data lives only on this phone. Save a backup to Files or iCloud Drive.'}
                onClick={() => navigate('settings/data')}
              />
            )}
          </div>
        </>
      )}

      {a.spent > 0 && (
        <>
          <SectionTitle title="Where it went" action={{ label: 'Breakdown', onClick: () => navigate('insights') }} />
          <div className="card">
            <ShareBar
              data={share}
              total={a.spent}
              onPick={(key) => {
                if (key === 'other') return navigate('insights');
                setActivityFilter({ categoryId: key });
                navigate('activity');
              }}
            />
          </div>
        </>
      )}

      <SectionTitle title="Budgets" action={{ label: budgeted.length ? 'Edit' : 'Set up', onClick: () => navigate('settings/budgets') }} />
      {budgeted.length ? (
        <div className="card flush">
          {budgeted.map((s) => (
            <button
              key={s.category.id}
              className="rank-row"
              onClick={() => {
                setActivityFilter({ categoryId: s.category.id });
                navigate('activity');
              }}
            >
              <div className="top">
                <CatAvatar category={s.category} />
                <span className="name ellipsis">{s.category.name}</span>
                <span className="amt">
                  {fmt0(s.spent)} <span className="muted small">/ {fmt0(s.budget!)}</span>
                </span>
              </div>
              <Meter
                value={s.spent}
                max={s.budget!}
                size="thin"
                color={`var(--${s.category.color})`}
                level={s.status === 'over' ? 'critical' : undefined}
                label={`${s.category.name} budget`}
              />
              <div className="sub">
                <span>
                  {s.status === 'over' ? (
                    <Status level="critical" label="Over budget" />
                  ) : s.status === 'at-risk' ? (
                    <Status level="warning" label={`Projected ${fmt0(s.projected)}`} />
                  ) : (
                    `${pct(Math.min(1, s.spent / s.budget!))} used`
                  )}
                </span>
                <span>{s.spent <= s.budget! ? `${fmt0(s.budget! - s.spent)} left` : `${fmt0(s.spent - s.budget!)} over`}</span>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <button className="card row" style={{ width: '100%', textAlign: 'left' }} onClick={() => navigate('settings/budgets')}>
          <Icon name="target" size={22} />
          <span className="grow">
            <b>Set monthly budgets</b>
            <div className="small muted">Get warned before you overspend on dining, shopping and more.</div>
          </span>
          <Icon name="right" />
        </button>
      )}

      {upcoming.length > 0 && (
        <>
          <SectionTitle title="Next 2 weeks" />
          <div className="card flush">
            {upcoming.map((u) => (
              <div key={u.key} className="list-item">
                <span className="avatar">{u.emoji}</span>
                <span className="grow">
                  <div className="title ellipsis">{u.title}</div>
                  <div className="subtitle">
                    {shortDate(u.date)} · in {daysBetween(today, u.date)} day{daysBetween(today, u.date) === 1 ? '' : 's'}
                  </div>
                </span>
                <span className={`amount num ${u.income ? 'pos' : ''}`}>
                  {u.income ? '+' : ''}
                  {fmt(u.amount)}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <SectionTitle
        title="Recent"
        action={{
          label: 'See all',
          onClick: () => {
            setActivityFilter({});
            navigate('activity');
          },
        }}
      />
      <div className="card flush">
        {recent.map((t) => (
          <TxRow key={t.id} tx={t} showDate />
        ))}
      </div>
      <div style={{ height: 8 }} />
      <button className="btn block" onClick={() => openSheet({ kind: 'tx' })}>
        <Icon name="plus" /> Add transaction
      </button>
    </div>
  );
}

function Welcome() {
  const { accounts, categories } = useData();
  const { openSheet, navigate } = useUI();
  const hasCard = accounts.some((a) => a.type === 'credit');
  const hasBudget = categories.some((c) => c.budget);
  const installed = isStandalone();
  return (
    <div>
      <TopBar title="Ledger" right={<SettingsButton />} />
      <div className="card welcome">
        <h2>Welcome 👋</h2>
        <div className="muted">Everything stays on this phone, works offline, and is yours. Here's how to get set up:</div>
        <ol className="steps">
          <li>
            <span className="grow">
              <b>Log your first expense</b>
              <div className="small muted">Tap + at the bottom. Type where you spent it and it picks the category.</div>
              <button className="btn primary small" style={{ marginTop: 8 }} onClick={() => openSheet({ kind: 'tx' })}>
                Add expense
              </button>
            </span>
          </li>
          <li className={hasCard ? 'done' : ''}>
            <span className="grow">
              <b>Add your credit cards</b>
              <div className="small muted">Limit, statement day and due day, to track utilization and never pay late.</div>
              {!hasCard && (
                <button className="btn small" style={{ marginTop: 8 }} onClick={() => openSheet({ kind: 'account', accountType: 'credit' })}>
                  Add a card
                </button>
              )}
            </span>
          </li>
          <li className={hasBudget ? 'done' : ''}>
            <span className="grow">
              <b>Set budgets</b>
              <div className="small muted">Optional, but this is what powers the “what to cut” alerts.</div>
              {!hasBudget && (
                <button className="btn small" style={{ marginTop: 8 }} onClick={() => navigate('settings/budgets')}>
                  Set budgets
                </button>
              )}
            </span>
          </li>
          <li>
            <span className="grow">
              <b>Already have history?</b>
              <div className="small muted">Bring over your old Claude artifact’s data, a spreadsheet, or a bank CSV.</div>
              <button className="btn small" style={{ marginTop: 8 }} onClick={() => openSheet({ kind: 'import' })}>
                Import data
              </button>
            </span>
          </li>
          <li className={installed ? 'done' : ''}>
            <span className="grow">
              <b>Put it on your home screen</b>
              <div className="small muted">
                {installed
                  ? 'Installed. Opens full-screen and works offline.'
                  : 'iPhone: Safari → Share → “Add to Home Screen”. Android: Chrome menu → “Install app”.'}
              </div>
            </span>
          </li>
        </ol>
      </div>
    </div>
  );
}
