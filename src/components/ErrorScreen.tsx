import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { Icon } from './Icon';
import { isStorageError, markStarted } from '../db/health';

/** Plain-text report the user can paste into a message: what broke, where, on which device. */
export function errorDetails(error: unknown): string {
  const e = error as { name?: string; message?: string; stack?: string; inner?: { name?: string; message?: string } } | null;
  const lines = [
    `Ledger ${__APP_VERSION__}`,
    `Screen: ${location.hash || '#/home'}`,
    `Device: ${navigator.userAgent}`,
    `Error: ${e?.name ?? 'Error'}: ${e?.message ?? String(error)}`,
  ];
  if (e?.inner) lines.push(`Cause: ${e.inner.name ?? 'Error'}: ${e.inner.message ?? ''}`);
  if (e?.stack) lines.push('', ...e.stack.split('\n').slice(0, 8));
  return lines.join('\n');
}

export function ErrorScreen({
  error,
  full = false,
  onRetry,
  retryLabel = 'Try again',
}: {
  error: unknown;
  /** Covers the whole app (nothing else rendered) rather than one screen. */
  full?: boolean;
  /** Re-render in place; without it the main button reloads the app. */
  onRetry?: () => void;
  retryLabel?: string;
}) {
  const [copied, setCopied] = useState(false);
  const storage = isStorageError(error);

  // The app is showing something useful, so the start-up watchdog shouldn't reload over it.
  useEffect(markStarted, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(errorDetails(error));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const message = (error as { message?: string } | null)?.message;

  return (
    <div className={full ? 'error-screen full' : 'error-screen'} role="alert">
      <div className="error-icon" aria-hidden>
        <Icon name="alert" size={26} />
      </div>
      <h2>{storage ? "Couldn't open your data" : 'Something went wrong'}</h2>
      <p className="muted">
        {storage
          ? "The phone's storage didn't respond. This is usually temporary, and reloading normally fixes it."
          : full
            ? 'Ledger hit a bug while drawing this page. Reloading normally gets you going again.'
            : 'This screen hit a bug. The other tabs still work.'}
      </p>
      {/* Storage errors are long and technical; the details are still in "Copy error details". */}
      {message && !storage && <p className="error-message tiny">{message}</p>}
      <div className="error-actions">
        {onRetry ? (
          <button className="btn primary block" onClick={onRetry}>
            {retryLabel}
          </button>
        ) : (
          <button className="btn primary block" onClick={() => location.reload()}>
            Reload
          </button>
        )}
        <button className="btn block" onClick={copy}>
          <Icon name={copied ? 'check' : 'copy'} size={18} />
          {copied ? 'Copied' : 'Copy error details'}
        </button>
      </div>
    </div>
  );
}

interface BoundaryProps {
  children: ReactNode;
  /** When this changes (e.g. the route), a crashed boundary tries rendering its children again. */
  resetKey?: unknown;
  fallback: (error: unknown, retry: () => void) => ReactNode;
}

interface BoundaryState {
  failed: boolean;
  error: unknown;
}

/** Stops one broken component from blanking the whole app (React removes everything on an uncaught render error). */
export class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { failed: false, error: null };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Ledger: render error', error, info.componentStack);
  }

  componentDidUpdate(prev: BoundaryProps) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.retry();
  }

  retry = () => this.setState({ failed: false, error: null });

  render() {
    return this.state.failed ? this.props.fallback(this.state.error, this.retry) : this.props.children;
  }
}
