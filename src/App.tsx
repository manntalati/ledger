import { useEffect } from 'react';
import { DataProvider, UIProvider, useData, useUI, type Sheet } from './state';
import { Home } from './screens/Home';
import { Activity } from './screens/Activity';
import { Insights } from './screens/Insights';
import { Credit } from './screens/Credit';
import { Settings } from './screens/Settings';
import { TxSheet } from './sheets/TxSheet';
import { AccountSheet, CategorySheet, RecurringSheet, ScoreSheet } from './sheets/EditSheets';
import { ImportSheet } from './sheets/ImportSheet';
import { Icon } from './components/Icon';
import { ErrorBoundary, ErrorScreen } from './components/ErrorScreen';
import { Sheet as SheetFrame } from './components/ui';
import { isStorageError } from './db/health';

export default function App() {
  return (
    <DataProvider>
      <UIProvider>
        <Shell />
      </UIProvider>
    </DataProvider>
  );
}

const TABS = [
  { route: 'home', label: 'Home', icon: 'home' },
  { route: 'activity', label: 'Activity', icon: 'list' },
  null, // add button
  { route: 'insights', label: 'Insights', icon: 'chart' },
  { route: 'credit', label: 'Credit', icon: 'card' },
] as const;

function Shell() {
  const { ready, settings, recoverStorage } = useData();
  const { route, navigate, sheets, closeSheet, openSheet, toast, showToast } = useUI();

  // A save or delete that hit a dropped storage connection: say so instead of silently doing nothing.
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (!isStorageError(e.reason)) return;
      e.preventDefault();
      showToast("That didn't go through. Try again in a second.");
      recoverStorage(e.reason);
    };
    window.addEventListener('unhandledrejection', onRejection);
    return () => window.removeEventListener('unhandledrejection', onRejection);
  }, [showToast, recoverStorage]);

  useEffect(() => {
    const theme = (settings.theme as string) || 'system';
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    // index.html applies this before anything loads, so a dark-theme launch doesn't flash light.
    try {
      localStorage.setItem('ledger:theme', theme);
    } catch {
      /* private mode: the theme still applies once data loads */
    }
    // Keep the browser/status bar color in step with a theme picked in Settings.
    document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((m) => {
      const forDark = m.media.includes('dark');
      m.content = theme === 'system' ? (forDark ? '#121214' : '#f7f6f3') : theme === 'dark' ? '#121214' : '#f7f6f3';
    });
  }, [settings.theme]);

  const [top, sub] = route.split('/');
  let screen;
  switch (top) {
    case 'activity':
      screen = <Activity />;
      break;
    case 'insights':
      screen = <Insights />;
      break;
    case 'credit':
      screen = <Credit />;
      break;
    case 'settings':
      screen = <Settings sub={sub} />;
      break;
    default:
      screen = <Home />;
  }

  return (
    <>
      <main className="app">
        <ErrorBoundary resetKey={route} fallback={(error, retry) => <ErrorScreen error={error} onRetry={retry} />}>
          {ready ? screen : null}
        </ErrorBoundary>
      </main>
      <nav className="tabbar" aria-label="Main">
        <div className="tabbar-inner">
          {TABS.map((t, i) =>
            t ? (
              <button key={t.route} className="tab" aria-current={top === t.route ? 'page' : undefined} onClick={() => navigate(t.route)}>
                <Icon name={t.icon} size={23} />
                {t.label}
              </button>
            ) : (
              <button key={i} className="fab" aria-label="Add transaction" onClick={() => openSheet({ kind: 'tx' })}>
                <Icon name="plus" size={28} stroke={2.5} />
              </button>
            ),
          )}
        </div>
      </nav>
      {sheets.map((s, i) => (
        <ErrorBoundary
          key={i}
          fallback={(error) => (
            <SheetFrame title="Something went wrong" onClose={closeSheet}>
              <ErrorScreen error={error} onRetry={closeSheet} retryLabel="Close" />
            </SheetFrame>
          )}
        >
          <SheetView sheet={s} onClose={closeSheet} />
        </ErrorBoundary>
      ))}
      {toast && (
        <div className="toast" role="status" key={toast.id}>
          <span>{toast.message}</span>
          {toast.action && <button onClick={toast.action.run}>{toast.action.label}</button>}
        </div>
      )}
    </>
  );
}

function SheetView({ sheet, onClose }: { sheet: Sheet; onClose: () => void }) {
  switch (sheet.kind) {
    case 'tx':
      return <TxSheet tx={sheet.tx} preset={sheet.preset} onClose={onClose} />;
    case 'category':
      return <CategorySheet category={sheet.category} categoryKind={sheet.categoryKind} onClose={onClose} />;
    case 'account':
      return <AccountSheet account={sheet.account} accountType={sheet.accountType} onClose={onClose} />;
    case 'recurring':
      return <RecurringSheet rec={sheet.rec} preset={sheet.preset} onClose={onClose} />;
    case 'score':
      return <ScoreSheet score={sheet.score} onClose={onClose} />;
    case 'import':
      return <ImportSheet onClose={onClose} />;
  }
}
