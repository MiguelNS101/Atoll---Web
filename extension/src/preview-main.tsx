import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './entrypoints/sidepanel/App';
import './styles/tokens.css';
import { SyncProvider } from './sync/SyncProvider';
import { ThemeProvider } from './theme/ThemeProvider';

function PreviewShell() {
  return (
    <ThemeProvider>
      <SyncProvider>
        <div
          className="flex min-h-[100dvh] w-full items-center justify-center bg-bg"
        >
          <div className="h-[100dvh] w-full max-w-[440px] overflow-hidden border-x border-border shadow-sm">
            <App />
          </div>
        </div>
      </SyncProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PreviewShell />
  </StrictMode>,
);
