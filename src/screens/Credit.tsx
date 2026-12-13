import { useMemo } from 'react';
import { useData, useUI } from '../state';
import { cardStatuses, creditActions, overallUtilization, scoreBand, utilizationBand, payToReach, SCORE_FACTORS } from '../lib/credit';
import { fmt, fmt0, pct } from '../lib/money';
import { shortDate, monthLabel } from '../lib/dates';
import { AlertRow, Meter, SectionTitle, SettingsButton, Status, TopBar } from '../components/ui';
import { LineChart } from '../components/Charts';
import { Icon } from '../components/Icon';

export function Credit() {
  const { accounts, txs, scores, today } = useData();
  const { openSheet } = useUI();
  const cards = useMemo(() => cardStatuses(accounts, txs, today), [accounts, txs, today]);
  const actions = useMemo(() => creditActions(cards, scores, today), [cards, scores, today]);
  const overall = overallUtilization(cards);
  const band = overall.utilization != null ? utilizationBand(overall.utilization) : null;
  const sorted = [...scores].sort((a, b) => (a.date < b.date ? -1 : 1));
  const latest = sorted[sorted.length - 1];
  const prev = sorted[sorted.length - 2];
  const checking = accounts.find((a) => a.type === 'checking' && !a.archived) ?? accounts.find((a) => a.type !== 'credit' && !a.archived);

  const lo = sorted.length ? Math.max(300, Math.floor((Math.min(...sorted.map((s) => s.score)) - 40) / 10) * 10) : 300;
  const hi = sorted.length ? Math.min(850, Math.ceil((Math.max(...sorted.map((s) => s.score)) + 30) / 10) * 10) : 850;

  return (
    <div>
      <TopBar title="Credit" right={<SettingsButton />} />

      {cards.length > 0 && (
        <div className="card hero">
          <div className="hero-label">Overall utilization</div>
          <div className="row" style={{ alignItems: 'baseline', gap: 12 }}>
            <div className="hero-value">{overall.utilization != null ? pct(overall.utilization) : '–'}</div>
            {band && <Status level={band.level} label={band.label} />}
          </div>
          {overall.limit > 0 && (
            <>
              <div style={{ margin: '12px 0 6px' }}>
                <Meter
                  value={Math.min(overall.owed, overall.limit * 0.6)}
                  max={overall.limit * 0.6}
                  ticks={[overall.limit * 0.1, overall.limit * 0.3]}
                  size="thick"
                  level={band?.level === 'good' ? 'good' : band?.level ?? 'accent'}
                  label="Utilization"
                />
              </div>
              <div className="tiny muted" style={{ position: 'relative', height: 16 }}>
                <span style={{ position: 'absolute', left: 0 }}>0%</span>
                <span style={{ position: 'absolute', left: `${100 / 6}%`, transform: 'translateX(-50%)' }}>10%</span>
                <span style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)' }}>30%</span>
                <span style={{ position: 'absolute', right: 0 }}>60%+</span>
              </div>
              <div className="hero-sub" style={{ marginTop: 10 }}>
                {fmt0(overall.owed)} owed of {fmt0(overall.limit)} total limit across {cards.filter((c) => c.limit).length} card
                {cards.filter((c) => c.limit).length === 1 ? '' : 's'}
              </div>
            </>
          )}
        </div>
      )}

      <SectionTitle title="Do this next" />
      <div className="card flush">
        {actions.map((x) => (
          <AlertRow
            key={x.title}
            level={x.level}
            title={x.title}
            detail={x.detail}
            onClick={
              x.title.startsWith('Add your credit') || x.title.startsWith('Finish')
                ? () => openSheet(x.title.startsWith('Add') ? { kind: 'account', accountType: 'credit' } : { kind: 'account', account: cards.find((c) => !c.limit || !c.account.statementDay || !c.account.dueDay)?.account })
                : x.title.startsWith('Log')
                  ? () => openSheet({ kind: 'score' })
                  : undefined
            }
          />
        ))}
      </div>

      <SectionTitle title="Your cards" action={{ label: '+ Add card', onClick: () => openSheet({ kind: 'account', accountType: 'credit' }) }} />
      {cards.length === 0 && (
        <button className="card row" style={{ width: '100%', textAlign: 'left' }} onClick={() => openSheet({ kind: 'account', accountType: 'credit' })}>
          <span className="avatar">💳</span>
          <span className="grow">
            <b>Add a credit card</b>
            <div className="small muted">Charges you log on it raise its balance, and payments lower it.</div>
          </span>
          <Icon name="right" />
        </button>
      )}
      {cards.map((c) => (
        <div key={c.account.id} className="card">
          <div className="row between" style={{ marginBottom: 10 }}>
            <div className="row" style={{ minWidth: 0 }}>
              <span className="avatar">💳</span>
              <div style={{ minWidth: 0 }}>
                <div className="ellipsis" style={{ fontWeight: 650 }}>{c.account.name}</div>
                {c.band && <Status level={c.band.level} label={`${pct(c.utilization!)} used · ${c.band.label}`} />}
              </div>
            </div>
            <button className="icon-btn" aria-label={`Edit ${c.account.name}`} onClick={() => openSheet({ kind: 'account', account: c.account })}>
              <Icon name="gear" size={18} />
            </button>
          </div>
          {c.limit ? (
            <>
              <Meter
                value={Math.max(0, c.owed)}
                max={c.limit}
                ticks={[c.limit * 0.1, c.limit * 0.3]}
                level={c.band?.level === 'good' ? 'good' : c.band?.level ?? 'accent'}
                label={`${c.account.name} utilization`}
              />
              <div className="row between small" style={{ marginTop: 6 }}>
                <span>
                  {c.owed >= 0 ? (
                    <>
                      <b className="num">{fmt(c.owed)}</b> <span className="muted">owed</span>
                    </>
                  ) : (
                    <>
                      <b className="num pos">{fmt(-c.owed)}</b> <span className="muted">credit balance</span>
                    </>
                  )}
                </span>
                <span className="muted num">{fmt0(c.limit)} limit</span>
              </div>
            </>
          ) : (
            <div className="small">
              <b className="num">{fmt(c.owed)}</b> <span className="muted">owed · add a limit to see utilization</span>
            </div>
          )}
          <div style={{ marginTop: 10 }}>
            {c.nextStatement && (
              <div className="kv">
                <span className="k">Statement closes</span>
                <span>
                  {shortDate(c.nextStatement)} · {c.daysToStatement === 0 ? 'today' : `${c.daysToStatement}d`}
                </span>
              </div>
            )}
            {c.nextDue && (
              <div className="kv">
                <span className="k">Payment due</span>
                <span>
                  {shortDate(c.nextDue)} · {c.daysToDue === 0 ? 'today' : `${c.daysToDue}d`}
                </span>
              </div>
            )}
            {c.paidThisCycle != null && (
              <div className="kv">
                <span className="k">Paid since last statement</span>
                <span>
                  {c.paidThisCycle > 0 ? <Status level="good" label={fmt(c.paidThisCycle)} /> : c.owed > 0 ? 'Nothing yet' : '–'}
                </span>
              </div>
            )}
            {c.paidThisCycle != null && (
              <div className="kv">
                <span className="k">Charged this cycle</span>
                <span className="num">{fmt(c.cycleSpend)}</span>
              </div>
            )}
            {c.limit && c.utilization != null && c.utilization >= 0.1 && (
              <div className="small muted" style={{ marginTop: 6 }}>
                Pay {fmt0(payToReach(c.owed, c.limit, 0.09))}
                {c.nextStatement ? ` before ${shortDate(c.nextStatement)}` : ''} to report under 10%.
              </div>
            )}
          </div>
          <div className="btn-row" style={{ marginTop: 12 }}>
            <button
              className="btn small"
              onClick={() =>
                openSheet({
                  kind: 'tx',
                  preset: { type: 'transfer', toAccountId: c.account.id, accountId: checking?.id, amount: Math.max(0, c.owed) || undefined },
                })
              }
            >
              Log payment
            </button>
            <button className="btn small" onClick={() => openSheet({ kind: 'tx', preset: { type: 'expense', accountId: c.account.id } })}>
              Log charge
            </button>
          </div>
        </div>
      ))}

      <SectionTitle title="Credit score" action={{ label: '+ Log score', onClick: () => openSheet({ kind: 'score' }) }} />
      <div className="card">
        {latest ? (
          <>
            <div className="row" style={{ alignItems: 'baseline', gap: 12 }}>
              <div className="hero-value">{latest.score}</div>
              <Status level={scoreBand(latest.score).level} label={scoreBand(latest.score).label} />
            </div>
            <div className="hero-sub">
              {shortDate(latest.date)}
              {latest.source ? ` · ${latest.source}` : ''}
              {prev ? (
                <>
                  {' · '}
                  <span className={latest.score >= prev.score ? 'pos' : 'neg'}>
                    {latest.score >= prev.score ? '▲' : '▼'} {Math.abs(latest.score - prev.score)}
                  </span>{' '}
                  since {shortDate(prev.date)}
                </>
              ) : null}
            </div>
            {sorted.length > 1 && (
              <div style={{ marginTop: 12 }}>
                <LineChart
                  ariaLabel="Credit score over time"
                  points={sorted.map((s) => ({ key: s.id, label: monthLabel(s.date.slice(0, 7)), value: s.score }))}
                  domain={[lo, hi]}
                  bands={[
                    { value: 580, label: 'Fair' },
                    { value: 670, label: 'Good' },
                    { value: 740, label: 'V.good' },
                    { value: 800, label: 'Exc.' },
                  ]}
                />
              </div>
            )}
            <div style={{ marginTop: 8 }}>
              {[...sorted]
                .reverse()
                .slice(0, 6)
                .map((s) => (
                  <button key={s.id} className="kv" style={{ width: '100%' }} onClick={() => openSheet({ kind: 'score', score: s })}>
                    <span className="k">
                      {shortDate(s.date)} {s.date.slice(0, 4)}
                      {s.source ? ` · ${s.source}` : ''}
                    </span>
                    <span className="num" style={{ fontWeight: 600 }}>
                      {s.score}
                    </span>
                  </button>
                ))}
            </div>
          </>
        ) : (
          <div className="small muted">
            Log your score once a month (free in most banking apps, Credit Karma, or Experian) to see whether it's moving the right way.
            <div>
              <button className="btn primary small" style={{ marginTop: 10 }} onClick={() => openSheet({ kind: 'score' })}>
                Log score
              </button>
            </div>
          </div>
        )}
      </div>

      <SectionTitle title="What moves your score" />
      <div className="card">
        {SCORE_FACTORS.map((f) => (
          <div key={f.name} style={{ marginBottom: 14 }}>
            <div className="row between small" style={{ marginBottom: 5 }}>
              <b>{f.name}</b>
              <span className="muted num">{f.weight}%</span>
            </div>
            <Meter value={f.weight} max={35} size="thin" label={f.name} />
            <div className="small muted" style={{ marginTop: 5 }}>
              {f.tip}
            </div>
          </div>
        ))}
        <div className="tiny faint">FICO's published weights. VantageScore weighs things similarly.</div>
      </div>
    </div>
  );
}
