import { Check, Layers, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import type { ColorToken } from '../../core/types';
import { atollDb } from '../../db/atollDb';
import { createIslandUseCase } from '../../db/useCases/islands';
import { useIslandsWithTabs } from '../../hooks/useIslands';
import { useTheme } from '../../theme/ThemeProvider';
import { CaptureTabsSheet, ISLAND_COLOR_TOKENS } from './CaptureTabsSheet';
import { IslandCard } from './IslandCard';

interface IslandsViewProps {
  deviceId: string;
  focusedIslandId?: string | null;
  externalFeedback?: string | null;
  onClearExternalFeedback?: () => void;
  adapter?: BrowserTabsAdapter;
}

export function IslandsView({
  deviceId,
  focusedIslandId = null,
  externalFeedback = null,
  onClearExternalFeedback,
  adapter = webExtensionTabsAdapter,
}: IslandsViewProps) {
  const { theme } = useTheme();
  const islands = useIslandsWithTabs(atollDb);

  const [showCaptureSheet, setShowCaptureSheet] = useState<boolean>(false);
  const [showNewIslandForm, setShowNewIslandForm] = useState<boolean>(false);
  const [newName, setNewName] = useState<string>('');
  const [newColor, setNewColor] = useState<ColorToken>('blue');
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (externalFeedback) {
      setFeedback(externalFeedback);
    }
  }, [externalFeedback]);

  const hasNativeTabGroups = adapter.supportsTabGroups();

  const handleCreateEmptyIsland = async () => {
    if (newName.trim().length === 0) return;
    const created = await createIslandUseCase(atollDb, {
      name: newName.trim(),
      colorToken: newColor,
      status: 'active',
    });
    setNewName('');
    setNewColor('blue');
    setShowNewIslandForm(false);
    setFeedback(`Ilha "${created.name}" criada.`);
  };

  return (
    <section className="flex flex-col gap-list-gap">
      {/* Compact Top Action Bar */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setShowCaptureSheet((prev) => !prev);
            setShowNewIslandForm(false);
          }}
          className="atoll-label inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-btn bg-primary px-3 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus whitespace-nowrap"
        >
          <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Capturar abas
        </button>

        <button
          type="button"
          onClick={() => {
            setShowNewIslandForm((prev) => !prev);
            setShowCaptureSheet(false);
          }}
          className="atoll-label inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1 rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          Nova ilha
        </button>
      </div>

      {/* Browser Capability Indicator */}
      <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
        <span className="atoll-label truncate">
          {hasNativeTabGroups ? 'Grupos Nativos (tabGroups)' : 'Modo Universal (Side Panel)'}
        </span>
        <span className="tabular-nums whitespace-nowrap">
          {islands.length} {islands.length === 1 ? 'ilha' : 'ilhas'}
        </span>
      </div>

      {/* Dismissible Feedback Banner */}
      {feedback ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-btn border border-border-focus bg-surface-elevated px-2.5 py-2 text-xs text-text-primary"
        >
          <span className="min-w-0 flex-1">
            {theme.chrome.terminalChrome ? theme.chrome.statusPrefix : ''}
            {feedback}
          </span>
          <button
            type="button"
            onClick={() => {
              setFeedback(null);
              onClearExternalFeedback?.();
            }}
            aria-label="Dispensar aviso"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-btn text-text-muted hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Inline Empty Island Creator */}
      {showNewIslandForm ? (
        <div className="atoll-card flex flex-col gap-2 rounded-card border border-border-focus bg-surface p-card">
          <div className="flex items-center justify-between">
            <span className="atoll-heading atoll-label text-xs text-text-primary">
              {theme.chrome.terminalChrome ? theme.chrome.commandPrefix : ''}
              Nova ilha vazia
            </span>
            <button
              type="button"
              onClick={() => setShowNewIslandForm(false)}
              aria-label="Cancelar nova ilha"
              className="text-text-muted hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <input
            type="text"
            maxLength={80}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void handleCreateEmptyIsland();
              }
            }}
            placeholder="Nome da ilha..."
            className="w-full rounded-input border border-border bg-bg px-2.5 py-2 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {ISLAND_COLOR_TOKENS.map((token) => {
                const active = newColor === token;
                return (
                  <button
                    key={token}
                    type="button"
                    aria-label={`Cor ${token}`}
                    onClick={() => setNewColor(token)}
                    className={`flex h-5 w-5 items-center justify-center rounded-chip border ${
                      active ? 'border-text-primary' : 'border-border'
                    }`}
                    style={{ backgroundColor: `var(--atoll-island-${token})` }}
                  >
                    {active ? (
                      <Check className="h-3 w-3 text-on-primary" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              disabled={newName.trim().length === 0}
              onClick={() => void handleCreateEmptyIsland()}
              className="atoll-label rounded-btn bg-primary px-3 py-1.5 text-xs text-on-primary disabled:opacity-40 whitespace-nowrap"
            >
              Criar
            </button>
          </div>
        </div>
      ) : null}

      {/* Capture Tabs Sheet */}
      {showCaptureSheet ? (
        <CaptureTabsSheet
          islands={islands}
          deviceId={deviceId}
          adapter={adapter}
          onClose={() => setShowCaptureSheet(false)}
          onCaptured={(msg) => {
            setShowCaptureSheet(false);
            setFeedback(msg);
          }}
        />
      ) : null}

      {/* Clean Start Empty State or Islands List */}
      {islands.length === 0 ? (
        <div className="atoll-card flex flex-col items-start gap-2.5 rounded-card border border-border bg-surface p-card">
          <div className="flex h-9 w-9 items-center justify-center rounded-btn bg-surface-elevated text-primary">
            <Layers className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="atoll-heading text-sm text-text-primary">
              Nenhuma ilha criada
            </p>
            <p className="text-xs text-text-muted">
              Capture as abas abertas da janela atual para estacionar sua sessão e liberar RAM, ou
              crie uma nova ilha vazia para organizar seu fluxo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => {
                setShowCaptureSheet(true);
                setShowNewIslandForm(false);
              }}
              className="atoll-label inline-flex min-h-[32px] items-center gap-1 rounded-btn bg-primary px-2.5 py-1 text-xs text-on-primary transition-opacity hover:opacity-90"
            >
              <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Capturar abas
            </button>
            <button
              type="button"
              onClick={() => {
                setShowNewIslandForm(true);
                setShowCaptureSheet(false);
              }}
              className="atoll-label inline-flex min-h-[32px] items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2.5 py-1 text-xs text-text-primary transition-colors hover:border-border-focus"
            >
              <Plus className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              Nova ilha
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-list-gap">
          {islands.map((island) => (
            <IslandCard
              key={island.id}
              island={island}
              deviceId={deviceId}
              highlighted={focusedIslandId === island.id}
              adapter={adapter}
              onFeedback={(msg) => setFeedback(msg)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
