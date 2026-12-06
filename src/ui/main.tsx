import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Handy for debugging in the browser console during development.
if (import.meta.env.DEV) {
  void import('./store.js').then(({ useStore }) => {
    (window as unknown as { woodcad: unknown }).woodcad = useStore;
  });
}
