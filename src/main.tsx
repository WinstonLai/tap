import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';

const isFramed = (() => {
  if ((window as unknown as { __TAP_FRAMED__?: boolean }).__TAP_FRAMED__) return true;
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
})();

if (!isFramed) {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}
