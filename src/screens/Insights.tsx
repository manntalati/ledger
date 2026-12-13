import { useMemo, useState } from 'react';
import { useData, useUI } from '../state';
import { analyzeMonth, monthlySeries, rangeByCategory, topMerchants } from '../lib/insights';
import { addMonths, monthLabel, monthLabelWithYear } from '../lib/dates';
import { fmt, fmt0, pct } from '../lib/money';
import { monthlyEquivalent, FREQ_LABEL } from '../lib/recurring';
import { AlertRow, CatAvatar, Empty, Meter, MonthSwitcher, SectionTitle, SettingsButton, TopBar, TxRow, Status } from '../components/ui';
import { ColumnChart } from '../components/Charts';

type Period = 1 | 3 | 6 | 12;

export function Insights() {
  const { txs, categories, recurring, today, catMap } = useData();
  const { month, navigate, setActivityFilter } = useUI();
  const [period, setPeriod] = useState<Period>(1);
  const [selCol, setSelCol] = useState<string | null>(null);

  const a = useMemo(() => analyzeMonth({ txs, categories, recurring, month, today }), [txs, categories, recurring, month, today]);
  const start = addMonths(month, -(period - 1));
  const range = useMemo(() => rangeByCategory(txs, start, month), [txs, start, month]);
  const series = useMemo(() => monthlySeries(txs, month, period === 12 ? 12 : 6), [txs, month, period]);
  // Monthly columns stacked by the 5 biggest categories in view; the rest fold into "Other".
  const stackCats = useMemo(() => {
    const totals = new Map<string, number>();
    for (const p of series) for (const [k, v] of p.byCategory) totals.set(k, (totals.get(k) ?? 0) + v);
    return [...totals.entries()]
      .filter(([k]) => k !== 'uncategorized' && catMap.has(k))
      .sort((x, y) => y[1] - x[1])
      .slice(0, 5)
      .map(([k]) => catMap.get(k)!);
  }, [series, catMap]);
  const restOf = (p: (typeof series)[number]) => p.spent - stackCats.reduce((sum, c) => sum + (p.byCategory.get(c.id) ?? 0), 0);

  const periodSpent = range.txs.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  const periodIncome = range.txs.filter((t) => t.type === 'income').reduce((s, t) => s + t.amount, 0);
  const merchants = useMemo(() => topMerchants(range.txs, 8), [range]);
  const biggest = useMemo(
    () => range.txs.filter((t) => t.type === 'expense').sort((x, y) => y.amount - x.amount).slice(0, 5),
    [range],
  );

  // Ranked category rows: single month uses the analysis (budgets, projections); multi-month uses averages.
  const rows = useMemo(() => {
    if (period === 1)
      return a.categories
        .filter((s) => s.spent > 0 || s.budget)
        .map((s) => ({ id: s.category.id, cat: s.category, value: s.spent, budget: s.budget, avg: s.avg, status: s.status, projected: s.projected }));
    return [...range.totals.entries()]
      .map(([id, v]) => ({ id, cat: catMap.get(id) ?? null, value: v, budget: catMap.get(id)?.budget ?? null, avg: null, status: null, projected: null }))
      .sort((x, y) => y.value - x.value);
  }, [period, a, range, catMap]);
  const rowMax = Math.max(1, ...rows.map((r) => Math.max(r.value, period === 1 ? r.budget ?? 0 : 0)));

  const recurringExpenses = recurring.filter((r) => r.active && r.type === 'expense');
  const recurringMonthly = recurringExpenses.reduce((s, r) => s + monthlyEquivalent(r), 0);
  const avgMonthly = periodSpent / period;
  const budgetRef = a.totalBudget > 0 ? { value: a.totalBudget, label: 'Budget' } : null;
  const nonzero = series.filter((p) => p.spent > 0);
  const avgRef = nonzero.length >= 2 ? { value: Math.round(nonzero.reduce((s, p) => s + p.spent, 0) / nonzero.length), label: 'Avg' } : null;

  if (!txs.length)
    return (
      <div>
        <TopBar title="Insights" right={<SettingsButton />} />
        <Empty emoji="📊" title="No data yet">
          Add a few transactions and your breakdowns show up here.
        </Empty>
      </div>
    );

  const essentialShare = a.spent > 0 ? a.essentialSpent / a.spent : 0;

  return (
    <div>
      <TopBar title="Insights" right={<SettingsButton />} />
      <MonthSwitcher />
      <div className="segmented" style={{ marginBottom: 12 }}>
        {([1, 3, 6, 12] as Period[]).map((p) => (
          <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>
            {p === 1 ? 'Month' : `${p} months`}
          </button>
        ))}
      </div>

      {period === 1 && (
        <>
          <SectionTitle title="What to rein in" />
          <div className="card flush">
            {a.cuts.length ? (
              a.cuts.map((c) => (
                <AlertRow
                  key={c.category.id}
                  level={c.severity}
                  title={`${c.category.emoji} ${c.headline}`}
                  detail={c.detail}
                  onClick={() => {
                    setActivityFilter({ categoryId: c.category.id });
                    navigate('activity');
                  }}
                />
              ))
            ) : (
              <AlertRow
                level="good"
                title={a.spent ? 'Nothing out of line' : 'No spending yet this month'}
                detail={
                  a.totalBudget || a.avgSpent
                    ? 'Every category is within budget and near your usual.'
                    : 'Set budgets (Settings → Budgets) and keep logging. After a month, Ledger compares each category to your average.'
                }
              />
            )}
          </div>

          {a.spent > 0 && (
            <>
              <SectionTitle title="Needs vs wants" />
              <div className="card">
                <div className="sharebar" style={{ height: 8, marginTop: 0 }}>
                  <div className="seg" style={{ flexGrow: a.essentialSpent, flexBasis: 0, background: 'var(--c1)' }} />
                  <div className="seg" style={{ flexGrow: a.discretionarySpent, flexBasis: 0, background: 'var(--c2)' }} />
                </div>
                <div className="legend">
                  <div className="legend-row" style={{ ['--k' as string]: 'var(--c1)' }}>
                    <span className="key" />
                    <span className="grow">Needs · {pct(essentialShare)}</span>
                    <b className="num">{fmt0(a.essentialSpent)}</b>
                  </div>
                  <div className="legend-row" style={{ ['--k' as string]: 'var(--c2)' }}>
                    <span className="key" />
                    <span className="grow">Wants · {pct(1 - essentialShare)}</span>
                    <b className="num">{fmt0(a.discretionarySpent)}</b>
                  </div>
                </div>
                <div className="small muted" style={{ marginTop: 10 }}>
                  A common rule of thumb is 50% needs / 30% wants / 20% savings. Mark categories as needs in Settings → Categories.
                </div>
              </div>
            </>
          )}
        </>
      )}

      <SectionTitle title={period === 1 ? 'By category' : `By category · ${monthLabelWithYear(start)} – ${monthLabel(month)}`} />
      <div className="card flush">
        {rows.length ? (
          rows.map((r) => (
            <button
              key={r.id}
              className="rank-row"
              onClick={() => {
                setActivityFilter({ categoryId: r.id });
                navigate('activity');
              }}
            >
              <div className="top">
                <CatAvatar category={r.cat} />
                <span className="name ellipsis">{r.cat?.name ?? 'Uncategorized'}</span>
                <span className="amt">{fmt0(r.value)}</span>
              </div>
              <Meter
                value={r.value}
                max={rowMax}
                size="thin"
                ticks={period === 1 && r.budget ? [r.budget] : []}
                color={r.cat ? `var(--${r.cat.color})` : 'var(--c0)'}
                level={r.status === 'over' ? 'critical' : undefined}
                label={r.cat?.name}
              />
              <div className="sub">
                <span>
                  {period === 1
                    ? `${pct(a.spent ? r.value / a.spent : 0)} of spending`
                    : `${fmt0(r.value / period)}/mo avg · ${pct(periodSpent ? r.value / periodSpent : 0)}`}
                </span>
                <span>
                  {period === 1 && r.status === 'over' ? (
                    <Status level="critical" label={`${fmt0(r.value - (r.budget ?? 0))} over budget`} />
                  ) : period === 1 && r.status === 'at-risk' ? (
                    <Status level="warning" label={`On pace for ${fmt0(r.projected ?? 0)}`} />
                  ) : period === 1 && r.budget ? (
                    `budget ${fmt0(r.budget)}`
                  ) : period === 1 && r.avg ? (
                    `usually ${fmt0(r.avg)}`
                  ) : (
                    ''
                  )}
                </span>
              </div>
            </button>
          ))
        ) : (
          <Empty emoji="🫙" title="No spending in this period" />
        )}
      </div>

      <SectionTitle title="Monthly spending" />
      <div className="card">
        <ColumnChart
          ariaLabel="Spending per month"
          data={series.map((p) => ({
            key: p.month,
            label: monthLabel(p.month),
            value: p.spent,
            segments: [
              ...stackCats.map((c) => ({ key: c.id, color: `var(--${c.color})`, value: p.byCategory.get(c.id) ?? 0 })),
              { key: 'other', color: 'var(--c0)', value: restOf(p) },
            ],
            detail: (
              <>
                <b>{monthLabelWithYear(p.month)}</b> · spent {fmt0(p.spent)} · income {fmt0(p.income)}
              </>
            ),
          }))}
          reference={budgetRef ?? avgRef}
          selected={selCol ?? month}
          onSelect={setSelCol}
          legend={[
            ...stackCats.map((c) => ({ key: c.id, name: c.name, color: `var(--${c.color})` })),
            ...(series.some((p) => restOf(p) > 0) ? [{ key: 'other', name: 'Other', color: 'var(--c0)' }] : []),
          ]}
        />
      </div>

      <SectionTitle title={period === 1 ? 'Cash flow' : `Cash flow · ${period} months`} />
      <div className="card">
        <div className="tiles two" style={{ marginTop: 0 }}>
          <div className="tile">
            <div className="label">Income</div>
            <div className="value num pos">{fmt0(periodIncome)}</div>
          </div>
          <div className="tile">
            <div className="label">Spent</div>
            <div className="value num">{fmt0(periodSpent)}</div>
          </div>
          <div className="tile">
            <div className="label">Saved</div>
            <div className={`value num ${periodIncome - periodSpent < 0 ? 'neg' : ''}`}>
              {periodIncome - periodSpent < 0 ? '−' : ''}
              {fmt0(Math.abs(periodIncome - periodSpent))}
            </div>
          </div>
          <div className="tile">
            <div className="label">Savings rate</div>
            <div className="value num">{periodIncome > 0 ? pct((periodIncome - periodSpent) / periodIncome) : '–'}</div>
            {period > 1 && <div className="delta">avg spend {fmt0(avgMonthly)}/mo</div>}
          </div>
        </div>
      </div>

      {merchants.length > 0 && (
        <>
          <SectionTitle title="Top places" />
          <div className="card flush">
            {merchants.map((m) => (
              <div key={m.name} className="list-item">
                <CatAvatar category={m.categoryId ? catMap.get(m.categoryId) : null} />
                <span className="grow">
                  <div className="title ellipsis">{m.name}</div>
                  <div className="subtitle">
                    {m.count} visit{m.count === 1 ? '' : 's'} · avg {fmt(Math.round(m.total / m.count))}
                  </div>
                </span>
                <span className="amount num">{fmt0(m.total)}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {biggest.length > 0 && (
        <>
          <SectionTitle title="Biggest purchases" />
          <div className="card flush">
            {biggest.map((t) => (
              <TxRow key={t.id} tx={t} showDate />
            ))}
          </div>
        </>
      )}

      <SectionTitle title="Recurring costs" action={{ label: 'Manage', onClick: () => navigate('settings/recurring') }} />
      <div className="card flush">
        {recurringExpenses.length ? (
          <>
            <div className="list-item">
              <span className="grow">
                <div className="title">Fixed costs per month</div>
                <div className="subtitle">Rent, bills and subscriptions you've set to repeat</div>
              </span>
              <span className="amount num">{fmt0(recurringMonthly)}</span>
            </div>
            {recurringExpenses
              .sort((x, y) => monthlyEquivalent(y) - monthlyEquivalent(x))
              .map((r) => (
                <div key={r.id} className="list-item">
                  <CatAvatar category={catMap.get(r.categoryId)} />
                  <span className="grow">
                    <div className="title ellipsis">{r.description}</div>
                    <div className="subtitle">{FREQ_LABEL[r.frequency]}</div>
                  </span>
                  <span className="amount num">{fmt(r.amount)}</span>
                </div>
              ))}
          </>
        ) : (
          <div className="list-item">
            <span className="grow small muted">
              No recurring items yet. Toggle “Repeats” when adding rent or a subscription to see your fixed costs here.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
