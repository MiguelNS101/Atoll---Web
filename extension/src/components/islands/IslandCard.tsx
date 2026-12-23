import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FolderInput,
  Globe,
  GripVertical,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { downloadTextFile } from '../../browser/fileIo';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import {
  exportIslandsJson,
  slugifyIslandFilename,
} from '../../core/islandsTransfer';
import { sanitizeFolderSegment } from '../../core/netscapeHtml';
import type { ColorToken, IslandTab } from '../../core/types';
import { normalizeUrl } from '../../core/urlNormalizer';
import { atollDb } from '../../db/atollDb';
import type { IslandsViewMode } from '../../db/localSettings';
import {
  captureActiveTabThumbnailInBackground,
  getBrowserFaviconUrl,
} from '../../db/thumbnailCache';
import { promoteIslandToFolderUseCase } from '../../db/useCases/islandBookmarkBridge';
import {
  addTabToIslandUseCase,
  deleteIslandUseCase,
  parkIslandUseCase,
  removeTabFromIslandUseCase,
  reorderIslandTabsUseCase,
  restoreIslandUseCase,
  updateIslandUseCase,
} from '../../db/useCases/islands';
import type { IslandWithTabs } from '../../hooks/useIslands';
import { useTabThumbnailUrl } from '../../hooks/useTabThumbnailUrl';
import { ISLAND_COLOR_TOKENS } from './CaptureTabsModal';
import {
  MIME_ATOLL_ISLAND,
  MIME_ATOLL_TABS,
  readIslandDragData,
  readTabsDragData,
  writeIslandDragData,
  writeTabsDragData,
  type ActiveDragState,
} from './islandsDnd';

interface IslandCardProps {
  island: IslandWithTabs;
  deviceId: string;
  viewMode?: IslandsViewMode;
  highlighted?: boolean;
  adapter?: BrowserTabsAdapter;
  activeDrag?: ActiveDragState;
  selectedTabIds?: Set<string>;
  selectionMode?: boolean;
  islandDropPosition?: 'before' | 'after' | null;
  onStartIslandDrag?: (islandId: string) => void;
  onIslandDragOver?: (islandId: string, position: 'before' | 'after') => void;
  onIslandDragLeave?: (islandId: string) => void;
  onDropIsland?: (
    draggedIslandId: string,
    targetIslandId: string,
    position: 'before' | 'after',
  ) => void;
  onStartTabDrag?: (
    tabId: string,
    sourceIslandId: string,
  ) => { tabIds: string[]; sourceIslandIds: string[] };
  onDropTabs?: (
    tabIds: string[],
    targetIslandId: string,
    targetIndex?: number,
  ) => Promise<void> | void;
  onDragEndAny?: () => void;
  onTabSelectClick?: (
    event: MouseEvent<HTMLElement>,
    islandId: string,
    orderedTabIds: string[],
    tabId: string,
  ) => boolean;
  onToggleTabCheckbox?: (islandId: string, tabId: string) => void;
  onFeedback: (message: string) => void;
}

interface DragOverTarget {
  tabId: string;
  position: 'before' | 'after';
}

const AUTO_EXPAND_HOVER_MS = 500;

function TabItemFavicon({ url, pageUrl }: { url: string | null; pageUrl: string }) {
  const candidates = useMemo(() => {
    const list: string[] = [];
    const extFavicon = getBrowserFaviconUrl(pageUrl, 32);
    if (extFavicon) list.push(extFavicon);
    if (url) list.push(url);
    return list;
  }, [url, pageUrl]);

  const [candidateIdx, setCandidateIdx] = useState(0);

  useEffect(() => {
    setCandidateIdx(0);
  }, [candidates]);

  const currentSrc = candidates[candidateIdx];
  if (!currentSrc) {
    return <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />;
  }

  return (
    <img
      src={currentSrc}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setCandidateIdx((prev) => prev + 1)}
      className="h-3.5 w-3.5 shrink-0 rounded-chip object-contain"
    />
  );
}

function TabGridPreview({
  tab,
  islandColorToken,
}: {
  tab: IslandTab;
  islandColorToken: ColorToken;
}) {
  const thumbnailUrl = useTabThumbnailUrl(tab.canonicalUrl, true);
  const iconCandidates = useMemo(() => {
    const list: string[] = [];
    const extFavicon = getBrowserFaviconUrl(tab.url, 64);
    if (extFavicon) list.push(extFavicon);
    if (tab.faviconUrl) list.push(tab.faviconUrl);
    return list;
  }, [tab.url, tab.faviconUrl]);

  const [thumbFailed, setThumbFailed] = useState(false);
  const [iconIdx, setIconIdx] = useState(0);

  useEffect(() => {
    setThumbFailed(false);
  }, [thumbnailUrl]);

  useEffect(() => {
    setIconIdx(0);
  }, [iconCandidates]);

  if (thumbnailUrl && !thumbFailed) {
    return (
      <img
        src={thumbnailUrl}
        alt=""
        loading="lazy"
        onError={() => setThumbFailed(true)}
        className="h-full w-full object-cover object-top"
      />
    );
  }

  const activeIconSrc = iconCandidates[iconIdx];
  const initial = (tab.domain.replace(/^www\./, '').charAt(0) || '?').toUpperCase();

  return (
    <div
      className="flex h-full w-full flex-col items-center justify-center gap-1.5 px-2"
      style={{
        background: `linear-gradient(135deg, color-mix(in srgb, var(--atoll-island-${islandColorToken}) 18%, var(--atoll-surface)) 0%, var(--atoll-surface-elevated) 100%)`,
      }}
    >
      <div className="flex h-9 w-9 items-center justify-center rounded-btn border border-border bg-surface">
        {activeIconSrc ? (
          <img
            src={activeIconSrc}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setIconIdx((prev) => prev + 1)}
            className="h-5 w-5 rounded-chip object-contain"
          />
        ) : (
          <span
            className="atoll-heading text-sm"
            style={{ color: `var(--atoll-island-${islandColorToken})` }}
          >
            {initial}
          </span>
        )}
      </div>
      <span className="max-w-[92%] truncate rounded-chip border border-border bg-surface px-1.5 py-0.5 text-[10px] text-text-muted">
        {tab.domain}
      </span>
    </div>
  );
}

export function IslandCard({
  island,
  deviceId,
  viewMode = 'list',
  highlighted = false,
  adapter = webExtensionTabsAdapter,
  activeDrag = null,
  selectedTabIds,
  selectionMode = false,
  islandDropPosition = null,
  onStartIslandDrag,
  onIslandDragOver,
  onIslandDragLeave,
  onDropIsland,
  onStartTabDrag,
  onDropTabs,
  onDragEndAny,
  onTabSelectClick,
  onToggleTabCheckbox,
  onFeedback,
}: IslandCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);
  const autoExpandTimerRef = useRef<number | null>(null);

  const [expanded, setExpanded] = useState<boolean>(island.status === 'active' || highlighted);
  const [editing, setEditing] = useState<boolean>(false);
  const [editName, setEditName] = useState<string>(island.name);
  const [editColor, setEditColor] = useState<ColorToken>(island.colorToken);

  const [promoting, setPromoting] = useState<boolean>(false);
  const [promoteFolder, setPromoteFolder] = useState<string>(
    `Ilhas/${sanitizeFolderSegment(island.name) || 'Sem Nome'}`,
  );
  const [promoteAfterAction, setPromoteAfterAction] = useState<'keep' | 'park' | 'delete'>('keep');

  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);

  const [dragOverTarget, setDragOverTarget] = useState<DragOverTarget | null>(null);
  const [cardTabDropHover, setCardTabDropHover] = useState<boolean>(false);

  const orderedTabIds = useMemo(() => island.tabs.map((t) => t.id), [island.tabs]);

  const clearAutoExpandTimer = () => {
    if (autoExpandTimerRef.current !== null) {
      window.clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (highlighted) {
      setExpanded(true);
    }
  }, [highlighted]);

  useEffect(() => {
    if (!activeDrag) {
      setDragOverTarget(null);
      setCardTabDropHover(false);
      clearAutoExpandTimer();
    }
  }, [activeDrag]);

  useEffect(() => {
    return () => {
      clearAutoExpandTimer();
    };
  }, []);

  const handleRestore = async () => {
    setBusy(true);
    try {
      const result = await restoreIslandUseCase(atollDb, adapter, island.id);
      if (result.openedCount === 0 && result.alreadyOpenCount > 0) {
        onFeedback(`Todas as abas de "${island.name}" já estavam abertas.`);
      } else {
        const modeSuffix = result.groupedNatively ? ' (grupo nativo)' : '';
        onFeedback(
          `${result.openedCount} ${result.openedCount === 1 ? 'aba restaurada' : 'abas restauradas'} em "${island.name}"${modeSuffix}.`,
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePark = async () => {
    setBusy(true);
    try {
      const result = await parkIslandUseCase(atollDb, adapter, island.id);
      const closedLabel =
        result.closedCount === 1
          ? '1 aba mantida e fechada'
          : `${result.closedCount} abas mantidas e fechadas`;
      const removedLabel =
        result.removedClosedCount === 1
          ? '1 já fechada removida'
          : `${result.removedClosedCount} já fechadas removidas`;

      if (result.closedCount > 0 && result.removedClosedCount > 0) {
        onFeedback(`Ilha estacionada: ${closedLabel} • ${removedLabel}.`);
      } else if (result.closedCount > 0) {
        onFeedback(`Ilha estacionada: ${closedLabel}.`);
      } else if (result.removedClosedCount > 0) {
        onFeedback(`Ilha estacionada: ${removedLabel}.`);
      } else {
        onFeedback(`"${island.name}" marcada como estacionada.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePin = async () => {
    await updateIslandUseCase(atollDb, island.id, { isPinned: !island.isPinned });
  };

  const handleSaveEdit = async () => {
    if (editName.trim().length === 0) return;
    await updateIslandUseCase(atollDb, island.id, {
      name: editName.trim(),
      colorToken: editColor,
    });
    setEditing(false);
    onFeedback(`Ilha "${editName.trim()}" atualizada.`);
  };

  const handlePromoteToFolder = async () => {
    setBusy(true);
    try {
      const result = await promoteIslandToFolderUseCase(atollDb, island.id, {
        folderPath: promoteFolder.trim() || undefined,
        afterAction: promoteAfterAction,
      });
      setPromoting(false);
      onFeedback(
        `${result.createdCount} ${result.createdCount === 1 ? 'salvo' : 'salvos'}, ${result.mergedCount} ${result.mergedCount === 1 ? 'mesclado' : 'mesclados'} em "${result.folderPath}".`,
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    await deleteIslandUseCase(atollDb, island.id);
    onFeedback(`Ilha "${island.name}" removida.`);
  };

  const handleExportIsland = () => {
    const json = exportIslandsJson([island], island.tabs, [island.id]);
    const slug = slugifyIslandFilename(island.name);
    downloadTextFile(
      `atoll-island-${slug}.json`,
      json,
      'application/json;charset=utf-8',
    );
    onFeedback(`Ilha "${island.name}" exportada.`);
  };

  const handleSaveActiveTab = async () => {
    const activeTab = await adapter.getActiveTab();
    if (!activeTab) {
      onFeedback('Nenhuma aba web ativa nesta janela.');
      return;
    }

    try {
      const canonical = normalizeUrl(activeTab.url).canonicalUrl;
      void captureActiveTabThumbnailInBackground(atollDb, canonical, adapter);
    } catch {
      // Ignore thumbnail capture errors
    }

    const res = await addTabToIslandUseCase(atollDb, island.id, {
      url: activeTab.url,
      title: activeTab.title,
      faviconUrl: activeTab.faviconUrl,
      isPinned: activeTab.pinned,
      sourceDevice: deviceId,
    });

    onFeedback(
      res.status === 'created'
        ? `Aba adicionada em "${island.name}".`
        : `Aba atualizada em "${island.name}" (sem duplicata).`,
    );
  };

  const handleMoveTab = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= island.tabs.length) return;

    const nextIds = island.tabs.map((t) => t.id);
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIndex, 0, moved);
    await reorderIslandTabsUseCase(atollDb, island.id, nextIds);
  };

  const handleRemoveTab = async (tab: IslandTab) => {
    await removeTabFromIslandUseCase(atollDb, tab.id);
  };

  const handleOpenSingleTab = async (tab: IslandTab) => {
    await adapter.openTab(tab.url, { active: true });
  };

  const handleCopyTabUrl = async (tab: IslandTab) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(tab.url);
        onFeedback('Link copiado para a área de transferência.');
      }
    } catch {
      onFeedback('Não foi possível copiar o link.');
    }
  };

  const handleTabClick = (event: MouseEvent<HTMLElement>, tab: IslandTab) => {
    if (onTabSelectClick && onTabSelectClick(event, island.id, orderedTabIds, tab.id)) {
      return;
    }
    void handleOpenSingleTab(tab);
  };

  // --- Dedicated Island Reorder Handle Drag ---
  const handleIslandHandleDragStart = (event: DragEvent<HTMLElement>) => {
    event.stopPropagation();
    writeIslandDragData(event.dataTransfer, island.id);
    if (cardRef.current && typeof event.dataTransfer.setDragImage === 'function') {
      event.dataTransfer.setDragImage(cardRef.current, 24, 24);
    }
    onStartIslandDrag?.(island.id);
  };

  const handleIslandHandleDragEnd = () => {
    onDragEndAny?.();
  };

  // --- Card-level Drag Over / Leave / Drop (for both Island Reorder & Cross-Island Tab Drops) ---
  const handleCardDragOver = (event: DragEvent<HTMLElement>) => {
    const types = Array.from(event.dataTransfer.types);
    const isIslandDrag =
      activeDrag?.kind === 'island' || types.includes(MIME_ATOLL_ISLAND);
    const isTabsDrag =
      activeDrag?.kind === 'tabs' || types.includes(MIME_ATOLL_TABS);

    if (isIslandDrag) {
      if (activeDrag?.kind === 'island' && activeDrag.islandId === island.id) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const rect = event.currentTarget.getBoundingClientRect();
      const position: 'before' | 'after' =
        event.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
      onIslandDragOver?.(island.id, position);
      return;
    }

    if (isTabsDrag) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (!cardTabDropHover) {
        setCardTabDropHover(true);
      }
      if (!expanded && autoExpandTimerRef.current === null) {
        autoExpandTimerRef.current = window.setTimeout(() => {
          autoExpandTimerRef.current = null;
          setExpanded(true);
        }, AUTO_EXPAND_HOVER_MS);
      }
    }
  };

  const handleCardDragLeave = (event: DragEvent<HTMLElement>) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) {
      return;
    }
    setCardTabDropHover(false);
    setDragOverTarget(null);
    clearAutoExpandTimer();
    onIslandDragLeave?.(island.id);
  };

  const handleCardDrop = async (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    clearAutoExpandTimer();
    setCardTabDropHover(false);
    setDragOverTarget(null);

    const islandPayload = readIslandDragData(event.dataTransfer);
    const draggedIslandId =
      islandPayload?.islandId ??
      (activeDrag?.kind === 'island' ? activeDrag.islandId : null);

    if (draggedIslandId && draggedIslandId !== island.id) {
      const rect = event.currentTarget.getBoundingClientRect();
      const position: 'before' | 'after' =
        islandDropPosition ??
        (event.clientY > rect.top + rect.height / 2 ? 'after' : 'before');
      onDropIsland?.(draggedIslandId, island.id, position);
      onDragEndAny?.();
      return;
    }

    const tabsPayload = readTabsDragData(event.dataTransfer);
    const draggedTabIds =
      tabsPayload?.tabIds ?? (activeDrag?.kind === 'tabs' ? activeDrag.tabIds : []);

    if (draggedTabIds.length > 0) {
      await onDropTabs?.(draggedTabIds, island.id);
      onDragEndAny?.();
    }
  };

  // --- Tab-level Native HTML5 Drag-and-Drop (Same-Island & Cross-Island) ---
  const handleTabDragStart = (event: DragEvent<HTMLElement>, tabId: string) => {
    event.stopPropagation();
    const payload = onStartTabDrag
      ? onStartTabDrag(tabId, island.id)
      : { tabIds: [tabId], sourceIslandIds: [island.id] };

    setDragOverTarget(null);
    writeTabsDragData(event.dataTransfer, payload.tabIds, payload.sourceIslandIds);
  };

  const handleTabDragOver = (
    event: DragEvent<HTMLElement>,
    targetTabId: string,
    axis: 'vertical' | 'horizontal',
  ) => {
    const types = Array.from(event.dataTransfer.types);
    const isTabsDrag =
      activeDrag?.kind === 'tabs' || types.includes(MIME_ATOLL_TABS);

    if (!isTabsDrag) {
      return;
    }
    if (activeDrag?.kind === 'tabs' && activeDrag.tabIds.includes(targetTabId)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    if (!cardTabDropHover) {
      setCardTabDropHover(true);
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const isAfter =
      axis === 'vertical'
        ? event.clientY > rect.top + rect.height / 2
        : event.clientX > rect.left + rect.width / 2;
    const position: 'before' | 'after' = isAfter ? 'after' : 'before';

    if (
      dragOverTarget?.tabId !== targetTabId ||
      dragOverTarget.position !== position
    ) {
      setDragOverTarget({ tabId: targetTabId, position });
    }
  };

  const handleTabDragLeave = (event: DragEvent<HTMLElement>, targetTabId: string) => {
    const related = event.relatedTarget as Node | null;
    if (related && event.currentTarget.contains(related)) {
      return;
    }
    if (dragOverTarget?.tabId === targetTabId) {
      setDragOverTarget(null);
    }
  };

  const handleTabDrop = async (
    event: DragEvent<HTMLElement>,
    targetTabId: string,
    targetIndex: number,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    clearAutoExpandTimer();

    const dropPosition =
      dragOverTarget?.tabId === targetTabId ? dragOverTarget.position : 'before';
    setDragOverTarget(null);
    setCardTabDropHover(false);

    const tabsPayload = readTabsDragData(event.dataTransfer);
    const draggedIds =
      tabsPayload?.tabIds ??
      (activeDrag?.kind === 'tabs' ? activeDrag.tabIds : []);

    if (draggedIds.length === 0) {
      onDragEndAny?.();
      return;
    }

    if (draggedIds.length === 1 && draggedIds[0] === targetTabId) {
      onDragEndAny?.();
      return;
    }

    const insertIndex = dropPosition === 'after' ? targetIndex + 1 : targetIndex;

    if (onDropTabs) {
      await onDropTabs(draggedIds, island.id, insertIndex);
    } else if (draggedIds.length === 1) {
      const sourceId = draggedIds[0];
      const nextIds = orderedTabIds.filter((id) => id !== sourceId);
      const targetIdxInFiltered = nextIds.indexOf(targetTabId);
      if (targetIdxInFiltered !== -1) {
        const idx =
          dropPosition === 'after' ? targetIdxInFiltered + 1 : targetIdxInFiltered;
        nextIds.splice(idx, 0, sourceId);
        await reorderIslandTabsUseCase(atollDb, island.id, nextIds);
      }
    }

    onDragEndAny?.();
  };

  const handleTabDragEnd = () => {
    setDragOverTarget(null);
    setCardTabDropHover(false);
    clearAutoExpandTimer();
    onDragEndAny?.();
  };

  const isDraggingThisIsland =
    activeDrag?.kind === 'island' && activeDrag.islandId === island.id;
  const isCrossIslandTabDropHover =
    cardTabDropHover &&
    activeDrag?.kind === 'tabs' &&
    !activeDrag.sourceIslandIds.every((id) => id === island.id);

  const tabCountLabel = `${island.tabs.length} ${island.tabs.length === 1 ? 'aba' : 'abas'}`;
  const statusLabel = island.status === 'active' ? 'Ativa' : 'Estacionada';

  return (
    <article
      ref={cardRef}
      onDragOver={handleCardDragOver}
      onDragLeave={handleCardDragLeave}
      onDrop={(e) => void handleCardDrop(e)}
      className={`atoll-card relative rounded-card border bg-surface p-card transition-all ${
        isCrossIslandTabDropHover
          ? 'border-border-focus ring-2 ring-primary'
          : highlighted
            ? 'border-border-focus'
            : 'border-border'
      } ${isDraggingThisIsland ? 'opacity-45' : ''}`}
    >
      {/* Island Reorder Insertion Indicator */}
      {islandDropPosition ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-2 z-20 h-1 rounded-chip bg-primary ${
            islandDropPosition === 'before' ? '-top-1.5' : '-bottom-1.5'
          }`}
        />
      ) : null}

      {/* Header Row */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-1">
          {/* Dedicated Island Drag Handle */}
          <span
            draggable
            onDragStart={handleIslandHandleDragStart}
            onDragEnd={handleIslandHandleDragEnd}
            title="Arraste para reordenar esta ilha"
            aria-label={`Arrastar ilha ${island.name}`}
            className="mt-0.5 inline-flex h-6 w-5 shrink-0 cursor-grab items-center justify-center rounded-btn text-text-muted transition-colors hover:bg-surface-elevated hover:text-text-primary active:cursor-grabbing"
          >
            <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
          </span>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className="flex min-w-0 flex-1 items-start gap-2 rounded-btn text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            <span
              aria-hidden="true"
              className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-chip"
              style={{ backgroundColor: `var(--atoll-island-${island.colorToken})` }}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                {expanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
                )}
                <h3 className="atoll-heading truncate text-sm text-text-primary">
                  {island.name}
                </h3>
                {island.isPinned ? (
                  <Pin className="h-3 w-3 shrink-0 text-primary" aria-label="Ilha fixada" />
                ) : null}
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-text-muted">
                {tabCountLabel} · <span className="atoll-label">{statusLabel}</span>
              </p>
            </div>
          </button>
        </div>

        {/* Primary Header Actions */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={busy || island.tabs.length === 0}
            onClick={() => void handleRestore()}
            title="Restaurar abas da ilha"
            className="atoll-label inline-flex min-h-[30px] items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 py-1 text-xs text-primary transition-colors hover:border-border-focus disabled:opacity-40 whitespace-nowrap"
          >
            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            Restaurar
          </button>

          {island.status === 'active' ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePark()}
              title="Estacionar abas abertas desta ilha"
              className="atoll-label inline-flex min-h-[30px] items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 py-1 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-40 whitespace-nowrap"
            >
              <Archive className="h-3 w-3 shrink-0" aria-hidden="true" />
              Estacionar
            </button>
          ) : null}
        </div>
      </div>

      {/* Subtle Cross-Island Drop Caption */}
      {isCrossIslandTabDropHover ? (
        <div className="mt-2 rounded-btn border border-border-focus bg-surface-elevated px-2.5 py-1.5 text-center text-[11px] font-medium text-primary">
          Soltar aqui para mover para {island.name}
        </div>
      ) : null}

      {/* Compact Secondary Utility Bar */}
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleTogglePin()}
            title={island.isPinned ? 'Desafixar ilha' : 'Fixar ilha no topo'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-btn border border-border bg-surface-elevated text-text-muted transition-colors hover:border-border-focus hover:text-text-primary"
          >
            {island.isPinned ? (
              <PinOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Pin className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setEditName(island.name);
              setEditColor(island.colorToken);
              setEditing((prev) => !prev);
              setPromoting(false);
              setConfirmDelete(false);
            }}
            title="Editar nome e cor"
            className="inline-flex h-7 w-7 items-center justify-center rounded-btn border border-border bg-surface-elevated text-text-muted transition-colors hover:border-border-focus hover:text-text-primary"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={island.tabs.length === 0}
            onClick={() => {
              setPromoteFolder(`Ilhas/${sanitizeFolderSegment(island.name) || 'Sem Nome'}`);
              setPromoting((prev) => !prev);
              setEditing(false);
              setConfirmDelete(false);
            }}
            title="Arquivar na Biblioteca"
            className="atoll-label inline-flex h-7 items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2 text-[11px] text-text-muted transition-colors hover:border-border-focus hover:text-primary disabled:opacity-40 whitespace-nowrap"
          >
            <FolderInput className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Arquivar
          </button>

          <button
            type="button"
            onClick={handleExportIsland}
            title="Exportar ilha (.json)"
            aria-label="Exportar ilha"
            className="inline-flex h-7 w-7 items-center justify-center rounded-btn border border-border bg-surface-elevated text-text-muted transition-colors hover:border-border-focus hover:text-primary"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          {confirmDelete ? (
            <>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="atoll-label rounded-btn border border-border bg-surface-elevated px-2 py-1 text-[11px] text-text-muted hover:text-text-primary whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="atoll-label rounded-btn border border-error bg-surface-elevated px-2 py-1 text-[11px] text-error whitespace-nowrap"
              >
                Confirmar exclusão
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void handleDelete()}
              title="Excluir ilha"
              className="inline-flex h-7 w-7 items-center justify-center rounded-btn border border-border bg-surface-elevated text-text-muted transition-colors hover:border-error hover:text-error"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Inline Promote to Library Folder Panel */}
      {promoting ? (
        <div className="mt-2.5 flex flex-col gap-2 rounded-input border border-border-focus bg-bg p-2.5">
          <div className="flex items-center justify-between">
            <span className="atoll-heading atoll-label text-xs text-primary">
              Arquivar na Biblioteca
            </span>
            <button
              type="button"
              onClick={() => setPromoting(false)}
              aria-label="Fechar arquivamento"
              className="text-text-muted hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <label className="flex flex-col gap-1 text-xs">
            <span className="atoll-label text-[11px] text-text-muted">Pasta destino</span>
            <input
              type="text"
              value={promoteFolder}
              onChange={(e) => setPromoteFolder(e.target.value)}
              className="w-full rounded-input border border-border bg-surface px-2.5 py-1.5 text-xs text-text-primary focus:border-border-focus focus:outline-none"
            />
          </label>

          <div className="flex flex-col gap-1 text-xs">
            <span className="atoll-label text-[11px] text-text-muted">Após arquivar</span>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'keep', label: 'Manter' },
                  { id: 'park', label: 'Estacionar' },
                  { id: 'delete', label: 'Remover' },
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setPromoteAfterAction(option.id)}
                  className={`atoll-label rounded-btn border px-2 py-1 text-[11px] transition-colors whitespace-nowrap ${
                    promoteAfterAction === option.id
                      ? 'border-border-focus bg-surface-elevated text-primary'
                      : 'border-border bg-surface text-text-muted hover:text-text-primary'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setPromoting(false)}
              className="atoll-label rounded-btn border border-border bg-surface px-2.5 py-1 text-xs text-text-muted"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePromoteToFolder()}
              className="atoll-label rounded-btn bg-primary px-3 py-1 text-xs text-on-primary disabled:opacity-40"
            >
              Confirmar
            </button>
          </div>
        </div>
      ) : null}

      {/* Inline Edit Form */}
      {editing ? (
        <div className="mt-2.5 flex flex-col gap-2 rounded-input border border-border bg-bg p-2.5">
          <input
            type="text"
            maxLength={80}
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            aria-label="Editar nome da ilha"
            className="w-full rounded-input border border-border bg-surface px-2.5 py-1.5 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {ISLAND_COLOR_TOKENS.map((token) => {
                const active = editColor === token;
                return (
                  <button
                    key={token}
                    type="button"
                    aria-label={`Cor ${token}`}
                    onClick={() => setEditColor(token)}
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
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="atoll-label rounded-btn border border-border bg-surface px-2 py-1 text-[11px] text-text-muted"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEdit()}
                className="atoll-label rounded-btn bg-primary px-2.5 py-1 text-[11px] text-on-primary"
              >
                Salvar
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Expanded Tabs Area (List Mode or Grid Mode with Unified Native DnD & Multi-Select) */}
      {expanded ? (
        <div className="mt-2.5 flex flex-col gap-1.5 border-t border-border pt-2.5">
          <button
            type="button"
            onClick={() => void handleSaveActiveTab()}
            className="atoll-label inline-flex min-h-[32px] w-full items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-2.5 py-1 text-xs text-primary transition-colors hover:border-border-focus whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Salvar aba ativa nesta ilha
          </button>

          {island.tabs.length === 0 ? (
            <p className="py-2 text-center text-xs text-text-muted">
              Nenhuma aba nesta ilha ainda.
            </p>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-2 gap-2">
              {island.tabs.map((tab, index) => {
                const isSelected = selectedTabIds?.has(tab.id) ?? false;
                const isDragging =
                  activeDrag?.kind === 'tabs' && activeDrag.tabIds.includes(tab.id);
                const isDropTarget = dragOverTarget?.tabId === tab.id;
                const showCheckbox = selectionMode || isSelected;

                return (
                  <div
                    key={tab.id}
                    draggable
                    onDragStart={(e) => handleTabDragStart(e, tab.id)}
                    onDragOver={(e) => handleTabDragOver(e, tab.id, 'horizontal')}
                    onDragLeave={(e) => handleTabDragLeave(e, tab.id)}
                    onDrop={(e) => void handleTabDrop(e, tab.id, index)}
                    onDragEnd={handleTabDragEnd}
                    className={`group relative flex cursor-grab flex-col overflow-hidden rounded-card border transition-all active:cursor-grabbing ${
                      isSelected
                        ? 'border-border-focus bg-surface-elevated ring-2 ring-primary'
                        : isDropTarget
                          ? 'border-border-focus bg-surface-elevated ring-2 ring-border-focus'
                          : 'border-border bg-surface-elevated hover:border-border-focus'
                    } ${isDragging ? 'opacity-45' : ''}`}
                  >
                    {isDropTarget ? (
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-y-0 z-10 w-1 bg-primary ${
                          dragOverTarget.position === 'before' ? 'left-0' : 'right-0'
                        }`}
                      />
                    ) : null}

                    {/* Preview Area (16:10) */}
                    <div className="relative aspect-[16/10] w-full overflow-hidden border-b border-border bg-bg">
                      <button
                        type="button"
                        onClick={(e) => handleTabClick(e, tab)}
                        aria-label={
                          selectionMode
                            ? `Selecionar ${tab.title}`
                            : `Abrir ${tab.title}`
                        }
                        className="block h-full w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-focus"
                      >
                        <TabGridPreview
                          tab={tab}
                          islandColorToken={island.colorToken}
                        />
                      </button>

                      {/* Selection Checkbox in Grid Mode */}
                      {showCheckbox ? (
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isSelected}
                          aria-label={`Selecionar ${tab.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleTabCheckbox?.(island.id, tab.id);
                          }}
                          className={`absolute left-1.5 top-1.5 z-10 inline-flex h-5 w-5 items-center justify-center rounded-chip border transition-colors ${
                            isSelected
                              ? 'border-primary bg-primary text-on-primary'
                              : 'border-border bg-surface/95 text-transparent hover:border-border-focus'
                          }`}
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                        </button>
                      ) : null}

                      {/* Discreet Hover / Focus Quick Actions */}
                      <div className="absolute right-1 top-1 flex items-center gap-0.5 rounded-btn border border-border bg-surface/95 p-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleOpenSingleTab(tab);
                          }}
                          title="Abrir aba"
                          aria-label="Abrir aba"
                          className="inline-flex h-5 w-5 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-primary"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCopyTabUrl(tab);
                          }}
                          title="Copiar link"
                          aria-label="Copiar link"
                          className="inline-flex h-5 w-5 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-text-primary"
                        >
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRemoveTab(tab);
                          }}
                          title="Remover aba"
                          aria-label="Remover aba"
                          className="inline-flex h-5 w-5 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-error"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>

                      {/* Accessible Keyboard Reorder Controls on Hover/Focus */}
                      <div className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded-btn border border-border bg-surface/95 p-0.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleMoveTab(index, -1);
                          }}
                          aria-label="Mover aba para trás"
                          className="inline-flex h-5 w-5 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-text-primary disabled:opacity-30"
                        >
                          <ChevronUp className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={index === island.tabs.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleMoveTab(index, 1);
                          }}
                          aria-label="Mover aba para frente"
                          className="inline-flex h-5 w-5 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-text-primary disabled:opacity-30"
                        >
                          <ChevronDown className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* Mini-Card Footer */}
                    <button
                      type="button"
                      onClick={(e) => handleTabClick(e, tab)}
                      className="flex flex-1 flex-col justify-between gap-1 p-2 text-left focus-visible:outline-none"
                    >
                      <p className="line-clamp-2 text-xs leading-snug text-text-primary">
                        {tab.title}
                      </p>
                      <p className="truncate text-[11px] text-text-muted">
                        {tab.domain}
                      </p>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <ul className="flex flex-col gap-1">
              {island.tabs.map((tab, index) => {
                const isSelected = selectedTabIds?.has(tab.id) ?? false;
                const isDragging =
                  activeDrag?.kind === 'tabs' && activeDrag.tabIds.includes(tab.id);
                const isDropTarget = dragOverTarget?.tabId === tab.id;
                const showCheckbox = selectionMode || isSelected;

                return (
                  <li
                    key={tab.id}
                    draggable
                    onDragStart={(e) => handleTabDragStart(e, tab.id)}
                    onDragOver={(e) => handleTabDragOver(e, tab.id, 'vertical')}
                    onDragLeave={(e) => handleTabDragLeave(e, tab.id)}
                    onDrop={(e) => void handleTabDrop(e, tab.id, index)}
                    onDragEnd={handleTabDragEnd}
                    className={`group relative flex items-center gap-1.5 rounded-btn border px-1.5 py-1.5 transition-all ${
                      isSelected
                        ? 'border-border-focus bg-surface-elevated ring-2 ring-primary'
                        : isDropTarget
                          ? 'border-border-focus bg-surface-elevated'
                          : 'border-border bg-bg hover:border-border-focus'
                    } ${isDragging ? 'opacity-45' : ''}`}
                  >
                    {isDropTarget ? (
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-chip bg-primary ${
                          dragOverTarget.position === 'before' ? '-top-1' : '-bottom-1'
                        }`}
                      />
                    ) : null}

                    <span
                      title="Arraste para reordenar ou mover para outra ilha"
                      aria-hidden="true"
                      className="inline-flex h-5 w-4 shrink-0 cursor-grab items-center justify-center text-text-muted hover:text-text-primary active:cursor-grabbing"
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </span>

                    {showCheckbox ? (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        aria-label={`Selecionar ${tab.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleTabCheckbox?.(island.id, tab.id);
                        }}
                        className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-chip border transition-colors ${
                          isSelected
                            ? 'border-primary bg-primary text-on-primary'
                            : 'border-border bg-surface text-transparent hover:border-border-focus'
                        }`}
                      >
                        <Check className="h-2.5 w-2.5" aria-hidden="true" />
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={(e) => handleTabClick(e, tab)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none"
                    >
                      <TabItemFavicon url={tab.faviconUrl} pageUrl={tab.url} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs text-text-primary">{tab.title}</p>
                        <p className="truncate text-[11px] text-text-muted">{tab.domain}</p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => void handleMoveTab(index, -1)}
                        aria-label="Subir aba"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-text-primary disabled:opacity-30"
                      >
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={index === island.tabs.length - 1}
                        onClick={() => void handleMoveTab(index, 1)}
                        aria-label="Descer aba"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-text-primary disabled:opacity-30"
                      >
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveTab(tab)}
                        aria-label="Remover aba"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-error"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </article>
  );
}
