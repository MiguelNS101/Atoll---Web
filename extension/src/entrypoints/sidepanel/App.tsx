import {
  Bookmark as BookmarkIcon,
  Cloud,
  CloudOff,
  Layers,
  Lock,
  Palette,
  RefreshCw,
  Search,
  Settings,
  Smartphone,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DevicesView } from '../../components/devices/DevicesView';
import { IslandsView } from '../../components/islands/IslandsView';
import { OnboardingModal } from '../../components/onboarding/OnboardingModal';
import { CommandPalette } from '../../components/search/CommandPalette';
import { SettingsView } from '../../components/settings/SettingsView';
import { VaultView } from '../../components/vault/VaultView';
import {
  getOnboardingCompleted,
  getOrCreateDeviceId,
  setOnboardingCompleted,
} from '../../db/localSettings';
import { useSync } from '../../sync/SyncProvider';
import { useTheme } from '../../theme/ThemeProvider';

type NavTab = 'islands' | 'library' | 'devices' | 'settings';

const NAV_ITEMS: ReadonlyArray<{
  id: NavTab;
  label: string;
  icon: typeof Layers;
}> = [
  { id: 'islands', label: 'Ilhas', icon: Layers },
  { id: 'library', label: 'Biblioteca', icon: BookmarkIcon },
  { id: 'devices', label: 'Dispositivos', icon: Smartphone },
  { id: 'settings', label: 'Ajustes', icon: Settings },
];

function getQuickCycleLabel(themeId: string): string {
  if (themeId === 'clean_light') return 'Light';
  if (themeId === 'clean_dark') return 'Dark';
  return 'Neon';
}

export default function App() {
  const { theme, themeId, setThemeId, themes } = useTheme();
  const { state: syncState, outboxCount, syncNow } = useSync();
  const [activeTab, setActiveTab] = useState<NavTab>('islands');
  const [deviceId, setDeviceId] = useState<string>('extension-local');
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(false);
  const [focusedIslandId, setFocusedIslandId] = useState<string | null>(null);
  const [islandExternalFeedback, setIslandExternalFeedback] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    void Promise.all([getOrCreateDeviceId(), getOnboardingCompleted()]).then(
      ([id, completed]) => {
        if (!active) return;
        setDeviceId(id);
        if (!completed) {
          setOnboardingOpen(true);
        }
      },
    );

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }

      if (event.key === 'Escape' && paletteOpen) {
        event.preventDefault();
        setPaletteOpen(false);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [paletteOpen]);

  const handleCycleTheme = () => {
    const currentIndex = themes.findIndex((item) => item.id === themeId);
    const nextPack = themes[(currentIndex + 1) % themes.length];
    setThemeId(nextPack.id);
  };

  const handleNavigateToIsland = useCallback((islandId: string, feedbackMessage?: string) => {
    setFocusedIslandId(islandId);
    if (feedbackMessage) {
      setIslandExternalFeedback(feedbackMessage);
    }
    setActiveTab('islands');
  }, []);

  const handleCompleteOnboarding = useCallback(() => {
    setOnboardingOpen(false);
    void setOnboardingCompleted(true);
  }, []);

  const handleHeaderSyncClick = () => {
    if (
      syncState.activeDriver === 'none' ||
      !syncState.isConfigured ||
      syncState.status === 'locked'
    ) {
      setActiveTab('settings');
      return;
    }
    if (syncState.status !== 'syncing') {
      void syncNow();
    }
  };

  const syncTitle =
    syncState.activeDriver === 'none' || !syncState.isConfigured
      ? 'Sync desativado — abrir Ajustes'
      : syncState.status === 'locked'
        ? 'Cofre E2EE bloqueado — abrir Ajustes para destravar'
        : syncState.status === 'syncing'
          ? 'Sincronizando...'
          : syncState.status === 'error'
            ? `Erro no sync: ${syncState.lastError ?? 'clique para tentar novamente'}`
            : outboxCount > 0
              ? `Sincronizar agora (${outboxCount} pendente${outboxCount > 1 ? 's' : ''})`
              : 'Sincronizar agora';

  return (
    <div className="flex h-screen w-full min-w-[320px] flex-col bg-bg text-text-primary font-ui">
      {/* Fixed Top Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-surface px-card py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="atoll-heading truncate text-base tracking-tight text-text-primary whitespace-nowrap">
            {theme.chrome.terminalChrome ? theme.chrome.commandPrefix : ''}
            Atoll
            {theme.chrome.blinkCursor ? (
              <span aria-hidden="true" className="atoll-cursor-blink text-primary">
                _
              </span>
            ) : null}
          </h1>
          <span className="atoll-label text-xs text-text-muted whitespace-nowrap">
            · {theme.shortCode}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Compact Clickable Sync Indicator */}
          <button
            type="button"
            onClick={handleHeaderSyncClick}
            title={syncTitle}
            aria-label={syncTitle}
            className={`relative inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-btn border px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus whitespace-nowrap ${
              syncState.status === 'error' || syncState.status === 'locked'
                ? 'border-error bg-surface-elevated text-error'
                : 'border-border bg-surface-elevated text-text-muted hover:border-border-focus hover:text-text-primary'
            }`}
          >
            {syncState.status === 'syncing' ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
            ) : syncState.status === 'locked' ? (
              <Lock className="h-3.5 w-3.5 text-error" aria-hidden="true" />
            ) : syncState.activeDriver === 'none' || !syncState.isConfigured ? (
              <CloudOff className="h-3.5 w-3.5 text-text-muted" aria-hidden="true" />
            ) : (
              <Cloud
                className={`h-3.5 w-3.5 ${
                  syncState.status === 'error' ? 'text-error' : 'text-primary'
                }`}
                aria-hidden="true"
              />
            )}
            {syncState.activeDriver !== 'none' && syncState.isConfigured && outboxCount > 0 ? (
              <span className="atoll-label rounded-chip bg-primary px-1.5 py-0.5 text-[10px] leading-none tabular-nums text-on-primary">
                {outboxCount > 99 ? '99+' : outboxCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            title="Busca global (Ctrl+K)"
            aria-label="Abrir busca global (Ctrl+K)"
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 py-1 text-xs text-text-muted transition-colors hover:border-border-focus hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus whitespace-nowrap"
          >
            <Search className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="text-[11px]">Ctrl+K</span>
          </button>

          <button
            type="button"
            onClick={handleCycleTheme}
            title="Alternar tema (Light / Dark / Neon)"
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-2.5 py-1 text-xs text-text-primary transition-colors hover:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus whitespace-nowrap"
          >
            <Palette className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            <span className="atoll-label">{getQuickCycleLabel(themeId)}</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className="flex-1 overflow-y-auto p-card">
        {activeTab === 'islands' && (
          <IslandsView
            deviceId={deviceId}
            focusedIslandId={focusedIslandId}
            externalFeedback={islandExternalFeedback}
            onClearExternalFeedback={() => setIslandExternalFeedback(null)}
          />
        )}

        {activeTab === 'library' && (
          <VaultView
            deviceId={deviceId}
            onNavigateToIsland={handleNavigateToIsland}
            onOpenSettings={() => setActiveTab('settings')}
          />
        )}

        {activeTab === 'devices' && (
          <DevicesView onOpenSettings={() => setActiveTab('settings')} />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            deviceId={deviceId}
            onOpenOnboarding={() => setOnboardingOpen(true)}
          />
        )}
      </main>

      {/* Fixed Bottom 4-Tab Bar */}
      <nav
        aria-label="Navegação principal"
        className="grid shrink-0 grid-cols-4 border-t border-border bg-surface"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-1 px-1 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus ${
                isActive ? 'text-primary' : 'text-text-muted hover:text-text-primary'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="atoll-label truncate text-[11px] whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Global Command Palette (Ctrl+K) */}
      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectIsland={handleNavigateToIsland}
      />

      {/* Clean Start Interactive Onboarding */}
      <OnboardingModal
        isOpen={onboardingOpen}
        onComplete={handleCompleteOnboarding}
      />
    </div>
  );
}
