import {
  ArrowRightLeft,
  Check,
  CheckSquare,
  Download,
  Layers,
  LayoutGrid,
  List,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { downloadTextFile, readFileAsText } from '../../browser/fileIo';
import {
  collectBindingsForIslands,
  syncMovedTabsInBrowser,
} from '../../browser/liveIslandSync';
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
  createIslandFromTabsUseCase,
  createIslandUseCase,
  importIslandsUseCase,
  moveTabsToIslandUseCase,
  removeTabsBatchUseCase,
  reorderIslandsUseCase,
  reorderIslandTabsUseCase,
} from '../../db/useCases/islands';
import { useIslandsWithTabs } from '../../hooks/useIslands';
import { useIslandSelection } from '../../hooks/useIslandSelection';
import { useTheme } from '../../theme/ThemeProvider';
import { CaptureTabsModal, ISLAND_COLOR_TOKENS } from './CaptureTabsModal';
import { IslandCard } from './IslandCard';
import {
  MIME_ATOLL_TABS,
  readTabsDragData,
  type ActiveDragState,
} from './islandsDnd';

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

  const selection = useIslandSelection(islands);

  const [showCaptureSheet, setShowCaptureSheet] = useState<boolean>(false);
  const [showNewIslandForm, setShowNewIslandForm] = useState<boolean>(false);
  const [newName, setNewName] = useState<string>('');
  const [newColor, setNewColor] = useState<ColorToken>('blue');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [importing, setImporting] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<IslandsViewMode>('list');

  // Unified Drag-and-Drop state
  const [activeDrag, setActiveDrag] = useState<ActiveDragState>(null);
  const [islandDropTarget, setIslandDropTarget] = useState<{
    islandId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [newIslandZoneHover, setNewIslandZoneHover] = useState<boolean>(false);

  // Batch Bar & Quick "Create Island From Tabs" state
  const [showBatchMoveMenu, setShowBatchMoveMenu] = useState<boolean>(false);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState<boolean>(false);
  const [pendingTabsForNewIsland, setPendingTabsForNewIsland] = useState<string[] | null>(null);
  const [fromTabsName, setFromTabsName] = useState<string>('');
  const [fromTabsColor, setFromTabsColor] = useState<ColorToken>('purple');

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

  useEffect(() => {
    if (selection.selectedTabIds.size === 0) {
      setShowBatchMoveMenu(false);
      setConfirmBatchDelete(false);
    }
  }, [selection.selectedTabIds.size]);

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

  const handleConfirmCreateIslandFromTabs = async () => {
    if (!pendingTabsForNewIsland || pendingTabsForNewIsland.length === 0) return;
    const trimmed = fromTabsName.trim();
    if (trimmed.length === 0) return;

    const tabIdsToMove = pendingTabsForNewIsland;
    const sourceIslandIds = selection.getSourceIslandIdsForTabs(tabIdsToMove);
    const sourceBindings = await collectBindingsForIslands(sourceIslandIds);

    const created = await createIslandFromTabsUseCase(
      atollDb,
      trimmed,
      fromTabsColor,
      tabIdsToMove,
    );

    await syncMovedTabsInBrowser(tabIdsToMove, sourceBindings, created.island.id, {
      adapter,
      mergedSourceTabIds: created.mergedSourceTabIds,
    });

    setPendingTabsForNewIsland(null);
    setFromTabsName('');
    setFromTabsColor('purple');
    selection.clearSelection();

    const countLabel =
      created.movedCount === 1 ? '1 aba movida' : `${created.movedCount} abas movidas`;
    setFeedback(`Nova ilha "${created.island.name}" criada (${countLabel}).`);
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

  // --- Unified Drag-and-Drop Handlers ---
  const handleStartIslandDrag = (islandId: string) => {
    setActiveDrag({ kind: 'island', islandId });
    setIslandDropTarget(null);
    setNewIslandZoneHover(false);
  };

  const handleIslandDragOver = (islandId: string, position: 'before' | 'after') => {
    setIslandDropTarget((prev) =>
      prev?.islandId === islandId && prev.position === position
        ? prev
        : { islandId, position },
    );
  };

  const handleIslandDragLeave = (islandId: string) => {
    setIslandDropTarget((prev) => (prev?.islandId === islandId ? null : prev));
  };

  const handleDropIsland = async (
    draggedIslandId: string,
    targetIslandId: string,
    position: 'before' | 'after',
  ) => {
    setActiveDrag(null);
    setIslandDropTarget(null);

    if (draggedIslandId === targetIslandId) return;

    const currentIds = islands.map((item) => item.id);
    if (!currentIds.includes(draggedIslandId) || !currentIds.includes(targetIslandId)) {
      return;
    }

    const filtered = currentIds.filter((id) => id !== draggedIslandId);
    const targetIdx = filtered.indexOf(targetIslandId);
    const insertIdx = position === 'after' ? targetIdx + 1 : targetIdx;
    filtered.splice(insertIdx, 0, draggedIslandId);

    const unchanged = filtered.every((id, idx) => id === currentIds[idx]);
    if (!unchanged) {
      await reorderIslandsUseCase(atollDb, filtered);
    }
  };

  const handleStartTabDrag = (
    tabId: string,
    sourceIslandId: string,
  ): { tabIds: string[]; sourceIslandIds: string[] } => {
    const tabIds = selection.selectedTabIds.has(tabId)
      ? selection.getOrderedSelectedTabIds()
      : [tabId];
    const sourceIslandIds = selection.getSourceIslandIdsForTabs(tabIds);
    if (sourceIslandIds.length === 0) {
      sourceIslandIds.push(sourceIslandId);
    }
    setActiveDrag({ kind: 'tabs', tabIds, sourceIslandIds });
    setIslandDropTarget(null);
    return { tabIds, sourceIslandIds };
  };

  const handleDropTabs = async (
    tabIds: string[],
    targetIslandId: string,
    targetIndex?: number,
  ) => {
    setActiveDrag(null);
    setIslandDropTarget(null);
    setNewIslandZoneHover(false);

    if (tabIds.length === 0) return;

    const targetIsland = islands.find((item) => item.id === targetIslandId);
    if (!targetIsland) return;

    const sourceIslandIds = selection.getSourceIslandIdsForTabs(tabIds);
    const allInSameIsland =
      sourceIslandIds.length === 1 && sourceIslandIds[0] === targetIslandId;

    // Fast path: reordering 1 or more tabs strictly within the same island
    if (allInSameIsland) {
      if (targetIndex === undefined) return;
      const currentIds = targetIsland.tabs.map((t) => t.id);
      const draggedSet = new Set(tabIds);
      const orderedDragged = currentIds.filter((id) => draggedSet.has(id));
      const remaining = currentIds.filter((id) => !draggedSet.has(id));

      // Adjust drop index relative to remaining items before targetIndex
      let adjustedIndex = 0;
      for (let i = 0; i < Math.min(targetIndex, currentIds.length); i += 1) {
        if (!draggedSet.has(currentIds[i])) {
          adjustedIndex += 1;
        }
      }

      remaining.splice(adjustedIndex, 0, ...orderedDragged);
      const unchanged = remaining.every((id, idx) => id === currentIds[idx]);
      if (!unchanged) {
        await reorderIslandTabsUseCase(atollDb, targetIslandId, remaining);
      }
      return;
    }

    // Cross-island move (1 or multiple tabs, possibly spanning multiple source islands)
    const sourceBindings = await collectBindingsForIslands(sourceIslandIds);
    const moveResult = await moveTabsToIslandUseCase(
      atollDb,
      tabIds,
      targetIslandId,
      targetIndex,
    );

    await syncMovedTabsInBrowser(tabIds, sourceBindings, targetIslandId, {
      adapter,
      mergedSourceTabIds: moveResult.mergedSourceTabIds,
    });

    if (tabIds.some((id) => selection.selectedTabIds.has(id))) {
      selection.clearSelection();
    }

    const totalAffected = moveResult.movedCount + moveResult.mergedCount;
    if (totalAffected > 0) {
      const movedLabel =
        moveResult.movedCount === 1
          ? '1 aba movida'
          : `${moveResult.movedCount} abas movidas`;
      if (moveResult.mergedCount > 0 && moveResult.movedCount > 0) {
        const mergedLabel =
          moveResult.mergedCount === 1
            ? '1 duplicata mesclada'
            : `${moveResult.mergedCount} duplicatas mescladas`;
        setFeedback(`${movedLabel} para "${targetIsland.name}" • ${mergedLabel}.`);
      } else if (moveResult.mergedCount > 0) {
        const mergedLabel =
          moveResult.mergedCount === 1
            ? '1 duplicata mesclada'
            : `${moveResult.mergedCount} duplicatas mescladas`;
        setFeedback(`${mergedLabel} em "${targetIsland.name}".`);
      } else {
        setFeedback(`${movedLabel} para "${targetIsland.name}".`);
      }
    }
  };

  const handleDragEndAny = () => {
    setActiveDrag(null);
    setIslandDropTarget(null);
    setNewIslandZoneHover(false);
  };

  // --- Quick Drop Zone: "+ Soltar aqui para criar nova ilha" ---
  const handleNewIslandZoneDragOver = (event: DragEvent<HTMLDivElement>) => {
    const types = Array.from(event.dataTransfer.types);
    if (activeDrag?.kind !== 'tabs' && !types.includes(MIME_ATOLL_TABS)) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (!newIslandZoneHover) {
      setNewIslandZoneHover(true);
    }
  };

  const handleNewIslandZoneDragLeave = (event: DragEvent<HTMLDivElement>) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) {
      return;
    }
    setNewIslandZoneHover(false);
  };

  const handleNewIslandZoneDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setNewIslandZoneHover(false);
    const payload = readTabsDragData(event.dataTransfer);
    const draggedTabIds =
      payload?.tabIds ?? (activeDrag?.kind === 'tabs' ? activeDrag.tabIds : []);
    setActiveDrag(null);
    if (draggedTabIds.length > 0) {
      setPendingTabsForNewIsland(draggedTabIds);
      setFromTabsName('');
      setFromTabsColor('purple');
      setShowNewIslandForm(false);
      setShowCaptureSheet(false);
    }
  };

  // --- Batch Bar Actions ---
  const handleBatchMoveToIsland = async (targetIslandId: string) => {
    const orderedIds = selection.getOrderedSelectedTabIds();
    setShowBatchMoveMenu(false);
    if (orderedIds.length === 0) return;
    await handleDropTabs(orderedIds, targetIslandId);
  };

  const handleBatchCreateNewIsland = () => {
    const orderedIds = selection.getOrderedSelectedTabIds();
    if (orderedIds.length === 0) return;
    setShowBatchMoveMenu(false);
    setConfirmBatchDelete(false);
    setPendingTabsForNewIsland(orderedIds);
    setFromTabsName('');
    setFromTabsColor('purple');
  };

  const handleBatchRemove = async () => {
    if (!confirmBatchDelete) {
      setConfirmBatchDelete(true);
      return;
    }
    const orderedIds = selection.getOrderedSelectedTabIds();
    setConfirmBatchDelete(false);
    if (orderedIds.length === 0) return;

    const result = await removeTabsBatchUseCase(atollDb, orderedIds);
    selection.clearSelection();
    setFeedback(
      result.removedCount === 1
        ? '1 aba removida.'
        : `${result.removedCount} abas removidas.`,
    );
  };

  const selectedCount = selection.selectedTabIds.size;

  return (
    <section
      className={`flex flex-col gap-list-gap ${selectedCount > 0 ? 'pb-28' : ''}`}
    >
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
            setPendingTabsForNewIsland(null);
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
            setPendingTabsForNewIsland(null);
          }}
          className="atoll-label inline-flex min-h-[36px] shrink-0 items-center justify-center gap-1 rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          Nova ilha
        </button>
      </div>

      {/* Capability Strip, Selection Toggle, View Mode Toggle (Lista | Grid), & Import/Export */}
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
          {/* Compact Multi-Select Toggle Button */}
          {islands.length > 0 ? (
            <button
              type="button"
              aria-pressed={selection.selectionMode}
              onClick={selection.toggleSelectionMode}
              title="Alternar modo de seleção múltipla (Ctrl/Shift+Clique também funciona)"
              className={`atoll-label inline-flex h-7 items-center gap-1 rounded-btn border px-2 text-[11px] transition-colors whitespace-nowrap ${
                selection.selectionMode || selectedCount > 0
                  ? 'border-border-focus bg-surface text-primary'
                  : 'border-border bg-surface-elevated text-text-muted hover:border-border-focus hover:text-text-primary'
              }`}
            >
              <CheckSquare className="h-3 w-3 shrink-0" aria-hidden="true" />
              Selecionar
            </button>
          ) : null}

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

      {/* Multi-Tab Drag Feedback Banner */}
      {activeDrag?.kind === 'tabs' && activeDrag.tabIds.length > 1 ? (
        <div
          role="status"
          className="flex items-center justify-center gap-1.5 rounded-btn border border-border-focus bg-surface-elevated px-2.5 py-1.5 text-xs font-medium text-primary"
        >
          <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Movendo {activeDrag.tabIds.length} abas
        </div>
      ) : null}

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

      {/* Inline "Create New Island From Selected/Dragged Tabs" Form */}
      {pendingTabsForNewIsland && pendingTabsForNewIsland.length > 0 ? (
        <div className="atoll-card flex flex-col gap-2 rounded-card border border-border-focus bg-surface p-card">
          <div className="flex items-center justify-between">
            <span className="atoll-heading atoll-label text-xs text-primary">
              {theme.chrome.terminalChrome ? theme.chrome.commandPrefix : ''}
              Nova ilha com {pendingTabsForNewIsland.length}{' '}
              {pendingTabsForNewIsland.length === 1 ? 'aba' : 'abas'}
            </span>
            <button
              type="button"
              onClick={() => setPendingTabsForNewIsland(null)}
              aria-label="Cancelar criação de ilha com abas"
              className="text-text-muted hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <input
            type="text"
            autoFocus
            maxLength={80}
            value={fromTabsName}
            onChange={(e) => setFromTabsName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void handleConfirmCreateIslandFromTabs();
              } else if (e.key === 'Escape') {
                setPendingTabsForNewIsland(null);
              }
            }}
            placeholder="Nome da nova ilha..."
            className="w-full rounded-input border border-border bg-bg px-2.5 py-2 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {ISLAND_COLOR_TOKENS.map((token) => {
                const active = fromTabsColor === token;
                return (
                  <button
                    key={token}
                    type="button"
                    aria-label={`Cor ${token}`}
                    onClick={() => setFromTabsColor(token)}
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
              disabled={fromTabsName.trim().length === 0}
              onClick={() => void handleConfirmCreateIslandFromTabs()}
              className="atoll-label rounded-btn bg-primary px-3 py-1.5 text-xs text-on-primary disabled:opacity-40 whitespace-nowrap"
            >
              Criar e mover
            </button>
          </div>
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

      {/* Quick Drop Zone: "+ Soltar aqui para criar nova ilha" (visible only while dragging tabs) */}
      {activeDrag?.kind === 'tabs' ? (
        <div
          onDragOver={handleNewIslandZoneDragOver}
          onDragLeave={handleNewIslandZoneDragLeave}
          onDrop={handleNewIslandZoneDrop}
          className={`flex items-center justify-center gap-1.5 rounded-card border border-dashed px-3 py-2.5 text-xs transition-all ${
            newIslandZoneHover
              ? 'border-border-focus bg-surface-elevated text-primary ring-2 ring-primary'
              : 'border-border bg-surface text-text-muted'
          }`}
        >
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="atoll-label">
            Soltar aqui para criar nova ilha
            {activeDrag.tabIds.length > 1 ? ` (${activeDrag.tabIds.length} abas)` : ''}
          </span>
        </div>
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
              activeDrag={activeDrag}
              selectedTabIds={selection.selectedTabIds}
              selectionMode={selection.selectionMode}
              islandDropPosition={
                islandDropTarget?.islandId === island.id
                  ? islandDropTarget.position
                  : null
              }
              onStartIslandDrag={handleStartIslandDrag}
              onIslandDragOver={handleIslandDragOver}
              onIslandDragLeave={handleIslandDragLeave}
              onDropIsland={(draggedId, targetId, pos) =>
                void handleDropIsland(draggedId, targetId, pos)
              }
              onStartTabDrag={handleStartTabDrag}
              onDropTabs={handleDropTabs}
              onDragEndAny={handleDragEndAny}
              onTabSelectClick={selection.handleTabClick}
              onToggleTabCheckbox={selection.toggleTab}
              onFeedback={(msg) => setFeedback(msg)}
            />
          ))}
        </div>
      )}

      {/* Sticky Contextual Batch Bar (visible whenever 1+ tabs are selected) */}
      {selectedCount > 0 ? (
        <div
          role="region"
          aria-label="Ações em lote para abas selecionadas"
          className="sticky bottom-2 z-30 flex flex-col gap-2 rounded-card border border-border-focus bg-surface p-2.5 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="atoll-heading text-xs text-primary tabular-nums">
              {selectedCount}{' '}
              {selectedCount === 1 ? 'aba selecionada' : 'abas selecionadas'}
            </span>
            <button
              type="button"
              onClick={selection.clearSelection}
              className="atoll-label inline-flex items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-text-muted hover:border-border-focus hover:text-text-primary"
            >
              <X className="h-3 w-3" aria-hidden="true" />
              Limpar
            </button>
          </div>

          {showBatchMoveMenu ? (
            <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-input border border-border bg-bg p-1.5">
              <div className="flex items-center justify-between px-1 pb-0.5">
                <span className="atoll-label text-[11px] text-text-muted">
                  Escolha a ilha de destino
                </span>
                <button
                  type="button"
                  onClick={() => setShowBatchMoveMenu(false)}
                  aria-label="Fechar lista de destino"
                  className="text-text-muted hover:text-text-primary"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </div>
              {islands.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  onClick={() => void handleBatchMoveToIsland(target.id)}
                  className="flex items-center justify-between gap-2 rounded-btn px-2 py-1.5 text-left text-xs text-text-primary transition-colors hover:bg-surface-elevated"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 rounded-chip"
                      style={{ backgroundColor: `var(--atoll-island-${target.colorToken})` }}
                    />
                    <span className="truncate">{target.name}</span>
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-text-muted">
                    {target.tabs.length}
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setShowBatchMoveMenu((prev) => !prev);
                setConfirmBatchDelete(false);
              }}
              className="atoll-label inline-flex min-h-[30px] flex-1 items-center justify-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 py-1 text-[11px] text-text-primary transition-colors hover:border-border-focus hover:text-primary whitespace-nowrap"
            >
              <ArrowRightLeft className="h-3 w-3 shrink-0" aria-hidden="true" />
              Mover para...
            </button>

            <button
              type="button"
              onClick={handleBatchCreateNewIsland}
              className="atoll-label inline-flex min-h-[30px] flex-1 items-center justify-center gap-1 rounded-btn bg-primary px-2 py-1 text-[11px] text-on-primary transition-opacity hover:opacity-90 whitespace-nowrap"
            >
              <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
              Nova ilha
            </button>

            {confirmBatchDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setConfirmBatchDelete(false)}
                  className="atoll-label inline-flex min-h-[30px] items-center rounded-btn border border-border bg-surface-elevated px-2 py-1 text-[11px] text-text-muted whitespace-nowrap"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void handleBatchRemove()}
                  className="atoll-label inline-flex min-h-[30px] items-center rounded-btn border border-error bg-surface-elevated px-2 py-1 text-[11px] text-error whitespace-nowrap"
                >
                  Confirmar
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleBatchRemove()}
                className="atoll-label inline-flex min-h-[30px] items-center justify-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 py-1 text-[11px] text-text-muted transition-colors hover:border-error hover:text-error whitespace-nowrap"
              >
                <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                Remover
              </button>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
