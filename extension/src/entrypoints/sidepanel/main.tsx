import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../styles/tokens.css';
import { SyncProvider } from '../../sync/SyncProvider';
import { ThemeProvider } from '../../theme/ThemeProvider';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <SyncProvider>
        <App />
      </SyncProvider>
    </ThemeProvider>
  </StrictMode>,
);
