import './lib/tracing';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { applyTheme, readThemeMode, resolveTheme, systemPrefersLight } from './lib/theme';
import './index.css';

// Apply the stored/system theme before the first render (#198); index.html
// has the same logic inline so the right mode paints even before the bundle.
applyTheme(resolveTheme(readThemeMode(), systemPrefersLight()));

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element not found');

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
