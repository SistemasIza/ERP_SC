import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/noto-emoji/400.css';
import App from './App.tsx';
import './index.css';

// Registra el service worker (PWA + Web Push). Es idempotente.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
