import { Check, Download, Layers, LayoutGrid, List, Plus, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { downloadTextFile, readFileAsText } from '../../browser/fileIo';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import {
  exportIslandsJson,
  formatExportDate,
} from '../../core/islandsTransfer';
import type { ColorToken } from '../../core/types';
import { atollDb } from '../../db/atollDb';
import {
  getIslandsViewMode,
  setIslandsViewMode,
  type IslandsViewMode,
} from '../../db/localSettings';
import {
  createIslandUseCase,
  importIslandsUseCase,
} from '../../db/useCases/islands';
import { useIslandsWithTabs } from '../../hooks/useIslands';
import { useTheme } from '../../theme/ThemeProvider';
import { CaptureTabsModal, ISLAND_COLOR_TOKENS } from './CaptureTabsModal';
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
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const [showCaptureSheet, setShowCaptureSheet] = useState<boolean>(false);
  const [showNewIslandForm, setShowNewIslandForm] = useState<boolean>(false);
  const [newName, setNewName] = useState<string>('');
  const [newColor, setNewColor] = useState<ColorToken>('blue');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importing, setImporting] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<IslandsViewMode>('list');

  useEffect(() => {
    let active = true;
    void getIslandsViewMode().then((storedMode) => {
      if (active) {
        setViewMode(storedMode);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (externalFeedback) {
      setFeedback(externalFeedback);
    }
  }, [externalFeedback]);

  const hasNativeTabGroups = adapter.supportsTabGroups();

  const handleChangeViewMode = (nextMode: IslandsViewMode) => {
    setViewMode(nextMode);
    void setIslandsViewMode(nextMode);
  };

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

  const handleExportAllIslands = async () => {
    const [allIslands, allTabs] = await Promise.all([
      atollDb.islands.toArray(),
      atollDb.islandTabs.toArray(),
    ]);
    const activeCount = allIslands.filter((item) => item.deletedAt === null).length;
    if (activeCount === 0) {
      setFeedback('Nenhuma ilha ativa para exportar.');
      return;
    }

    const nowMs = Date.now();
    const json = exportIslandsJson(allIslands, allTabs, undefined, nowMs);
    downloadTextFile(
      `atoll-islands-${formatExportDate(nowMs)}.json`,
      json,
      'application/json;charset=utf-8',
    );
    setFeedback(
      `${activeCount} ${activeCount === 1 ? 'ilha exportada' : 'ilhas exportadas'}.`,
    );
  };

  const handleImportFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    setImporting(true);
    try {
      const content = await readFileAsText(file);
      const result = await importIslandsUseCase(atollDb, content);
      const islandLabel =
        result.islandsImported === 1 ? 'ilha importada' : 'ilhas importadas';
      const tabLabel = result.tabsImported === 1 ? 'aba' : 'abas';

      if (result.islandsImported === 0 && result.tabsImported === 0) {
        setFeedback('Nenhuma ilha ou aba nova encontrada no arquivo.');
      } else if (result.islandsImported === 0) {
        setFeedback(
          `${result.tabsImported} ${tabLabel} adicionada${result.tabsImported === 1 ? '' : 's'} em ilhas existentes.`,
        );
      } else {
        setFeedback(
          `${result.islandsImported} ${islandLabel} (${result.tabsImported} ${tabLabel}).`,
        );
      }
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Falha ao importar arquivo JSON de ilhas.',
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="flex flex-col gap-list-gap">
      {/* Hidden JSON File Input for Island Import */}
      <input
        ref={importInputRef}
        type="file"
        accept=".json,application/json"
        onChange={(e) => void handleImportFileChange(e)}
        className="hidden"
        aria-label="Importar ilhas de arquivo JSON"
      />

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

      {/* Capability Strip, View Mode Toggle (Lista | Grid), & Import/Export Controls */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-text-muted">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="atoll-label truncate">
            {hasNativeTabGroups ? 'Grupos Nativos' : 'Side Panel'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums whitespace-nowrap">
            {islands.length} {islands.length === 1 ? 'ilha' : 'ilhas'}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Compact List | Grid View Switcher */}
          <div
            role="group"
            aria-label="Modo de visualização das abas"
            className="inline-flex items-center rounded-btn border border-border bg-surface-elevated p-0.5"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'list'}
              onClick={() => handleChangeViewMode('list')}
              title="Visualização em Lista"
              className={`atoll-label inline-flex h-6 items-center gap-1 rounded-btn px-1.5 text-[11px] transition-colors whitespace-nowrap ${
                viewMode === 'list'
                  ? 'bg-surface text-primary border border-border-focus'
                  : 'text-text-muted hover:text-text-primary border border-transparent'
              }`}
            >
              <List className="h-3 w-3 shrink-0" aria-hidden="true" />
              Lista
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'grid'}
              onClick={() => handleChangeViewMode('grid')}
              title="Visualização em Grid com preview"
              className={`atoll-label inline-flex h-6 items-center gap-1 rounded-btn px-1.5 text-[11px] transition-colors whitespace-nowrap ${
                viewMode === 'grid'
                  ? 'bg-surface text-primary border border-border-focus'
                  : 'text-text-muted hover:text-text-primary border border-transparent'
              }`}
            >
              <LayoutGrid className="h-3 w-3 shrink-0" aria-hidden="true" />
              Grid
            </button>
          </div>

          <button
            type="button"
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
            title="Importar ilhas (.json)"
            aria-label="Importar ilhas (.json)"
            className="atoll-label inline-flex h-7 items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 text-[11px] text-text-primary transition-colors hover:border-border-focus hover:text-primary disabled:opacity-40 whitespace-nowrap"
          >
            <Upload className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={islands.length === 0}
            onClick={() => void handleExportAllIslands()}
            title="Exportar todas as ilhas (.json)"
            aria-label="Exportar todas as ilhas (.json)"
            className="atoll-label inline-flex h-7 items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 text-[11px] text-text-primary transition-colors hover:border-border-focus hover:text-primary disabled:opacity-40 whitespace-nowrap"
          >
            <Download className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
        </div>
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

      {/* Capture Tabs Modal */}
      {showCaptureSheet ? (
        <CaptureTabsModal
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
              viewMode={viewMode}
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
