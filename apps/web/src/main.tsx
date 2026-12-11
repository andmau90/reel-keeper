import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App/App.js';
import { ThemeProvider } from './design-system/theme/ThemeProvider/ThemeProvider';
import './design-system/tokens.css';
import './design-system/global.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element was not found.');
}

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);
