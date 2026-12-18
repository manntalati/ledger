import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ErrorBoundary, ErrorScreen } from './components/ErrorScreen';
import { requestPersistence } from './pwa';
import './styles/app.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallback={(error) => <ErrorScreen error={error} full />}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Offline support + silent auto-update when a new version is deployed.
registerSW({ immediate: true });
requestPersistence().catch(() => {});
