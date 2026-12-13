import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';
import { useData, useUI } from '../state';
import type { Account, Category, Transaction } from '../lib/types';
import type { StatusLevel } from '../lib/credit';
import { fmt } from '../lib/money';
import { addMonths, monthLabel, dayLabel } from '../lib/dates';

export function TopBar({ title, back, right }: { title: string; back?: string; right?: ReactNode }) {
  const { navigate } = useUI();
  return (
    <header className="topbar">
      {back && (
        <button className="icon-btn back" aria-label="Back" onClick={() => navigate(back)}>
          <Icon name="left" size={24} />
        </button>
      )}
      <h1>{title}</h1>
      {right}
    </header>
  );
}

export function SettingsButton() {
  const { navigate } = useUI();
  return (
    <button className="icon-btn" aria-label="Settings" onClick={() => navigate('settings')}>
      <Icon name="gear" size={22} />
    </button>
  );
}

export function MonthSwitcher() {
  const { month, setMonth } = useUI();
  const { today } = useData();
  const cur = today.slice(0, 7);
  const label = month.slice(0, 4) === cur.slice(0, 4) ? monthLabel(month, true).split(' ')[0] : monthLabel(month, true);
  return (
    <div className="month-switch">
      <button aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}>
        <Icon name="left" />
      </button>
      <button className="label" style={{ width: 'auto', padding: '0 12px' }} onClick={() => setMonth(cur)}>
        {label}
        {month === cur ? '' : ' ·  ↺'}
      </button>
      <button aria-label="Next month" disabled={month >= cur} onClick={() => setMonth(addMonths(month, 1))}>
        <Icon name="right" />
      </button>
    </div>
  );
}

export function Sheet({ title, onClose, children, right }: { title: string; onClose: () => void; children: ReactNode; right?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="sheet-grip" />
        <div className="sheet-head">
          <h3>{title}</h3>
          {right}
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={22} />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </>
  );
}

export function Meter({
  value,
  max,
  level,
  ticks = [],
  size,
  label,
  color,
}: {
  value: number;
  max: number;
  level?: StatusLevel | 'accent';
  ticks?: number[];
  size?: 'thin' | 'thick';
  label?: string;
  /** Fill color (e.g. a category's); a warning/critical level still wins. */
  color?: string;
}) {
  const ratio = max > 0 ? Math.max(0, value / max) : 0;
  const alarm = level === 'warning' || level === 'serious' || level === 'critical';
  const fill = alarm ? `var(--${level})` : color ?? (level && level !== 'accent' ? `var(--${level})` : 'var(--accent)');
  return (
    <div
      className={`meter ${size ?? ''}`}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-label={label}
    >
      <div className="fill" style={{ width: `${Math.min(1, ratio) * 100}%`, ['--fill' as string]: fill }} />
      {ticks.map((t) => (
        <div key={t} className="tick" style={{ left: `${(t / max) * 100}%` }} />
      ))}
    </div>
  );
}

const LEVEL_ICON: Record<StatusLevel, string> = {
  good: 'check',
  warning: 'alert',
  serious: 'alert',
  critical: 'alert',
  info: 'info',
};

export function Status({ level, label }: { level: StatusLevel; label: string }) {
  return (
    <span className="status" data-level={level}>
      <Icon name={LEVEL_ICON[level]} size={14} stroke={2.5} />
      {label}
    </span>
  );
}

export function AlertRow({
  level,
  title,
  detail,
  onClick,
}: {
  level: StatusLevel;
  title: string;
  detail?: ReactNode;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className="alert" data-level={level} onClick={onClick}>
      <span className="icon">
        <Icon name={LEVEL_ICON[level]} size={16} stroke={2.5} />
      </span>
      <span className="grow">
        <div className="title">{title}</div>
        {detail && <div className="detail">{detail}</div>}
      </span>
    </Tag>
  );
}

export function CatAvatar({ category, fallback = '❔' }: { category?: Category | null; fallback?: string }) {
  return (
    <span className="avatar" style={{ ['--cat' as string]: category ? `var(--${category.color})` : 'var(--c0)' }}>
      {category?.emoji ?? fallback}
    </span>
  );
}

export function TxRow({ tx, showDate }: { tx: Transaction; showDate?: boolean }) {
  const { catMap, accMap } = useData();
  const { openSheet } = useUI();
  const cat = tx.categoryId ? catMap.get(tx.categoryId) : null;
  const acc = accMap.get(tx.accountId);
  const to = tx.toAccountId ? accMap.get(tx.toAccountId) : null;
  let subtitle: string;
  let amount: ReactNode;
  if (tx.type === 'transfer') {
    subtitle = `${acc?.name ?? '?'} → ${to?.name ?? '?'}`;
    amount = <span className="amount num">{fmt(tx.amount)}</span>;
  } else {
    subtitle = [cat?.name ?? 'Uncategorized', acc?.name].filter(Boolean).join(' · ');
    amount =
      tx.type === 'income' ? (
        <span className="amount num pos">+{fmt(tx.amount)}</span>
      ) : (
        <span className="amount num">−{fmt(tx.amount)}</span>
      );
  }
  if (showDate) subtitle = `${dayLabel(tx.date)} · ${subtitle}`;
  return (
    <button className="list-item" onClick={() => openSheet({ kind: 'tx', tx })}>
      {tx.type === 'transfer' ? (
        <span className="avatar">{to?.type === 'credit' ? '💳' : '🔁'}</span>
      ) : (
        <CatAvatar category={cat} />
      )}
      <span className="grow">
        <div className="title ellipsis">
          {tx.description || cat?.name || 'Transaction'}
          {tx.recurringId ? <span className="faint small"> ↻</span> : null}
        </div>
        <div className="subtitle ellipsis">{subtitle}</div>
      </span>
      {amount}
    </button>
  );
}

export function TxGroups({ txs }: { txs: Transaction[] }) {
  const groups = new Map<string, Transaction[]>();
  for (const t of [...txs].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1))) {
    let g = groups.get(t.date);
    if (!g) groups.set(t.date, (g = []));
    g.push(t);
  }
  return (
    <>
      {[...groups.entries()].map(([date, list]) => {
        const spent = list.filter((t) => t.type === 'expense').reduce((s, t) => s + t.amount, 0);
        return (
          <div key={date}>
            <div className="day-header">
              <span>{dayLabel(date)}</span>
              {spent > 0 && <span className="num">−{fmt(spent)}</span>}
            </div>
            <div className="card flush">
              {list.map((t) => (
                <TxRow key={t.id} tx={t} />
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

export function Empty({ emoji, title, children }: { emoji: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="big">{emoji}</div>
      <div style={{ fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>{title}</div>
      {children}
    </div>
  );
}

export function SectionTitle({ title, action }: { title: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="section-title">
      <h2>{title}</h2>
      {action && (
        <button className="link" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}

export function accountLabel(a: Account): string {
  return a.type === 'credit' ? `💳 ${a.name}` : a.type === 'cash' ? `💵 ${a.name}` : `🏦 ${a.name}`;
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span>
        <div style={{ fontWeight: 550 }}>{label}</div>
        {hint && <div className="small muted">{hint}</div>}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
