import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  FolderInput,
  Globe,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import { sanitizeFolderSegment } from '../../core/netscapeHtml';
import type { ColorToken, IslandTab } from '../../core/types';
import { atollDb } from '../../db/atollDb';
import { promoteIslandToFolderUseCase } from '../../db/useCases/islandBookmarkBridge';
import {
  addTabToIslandUseCase,
  deleteIslandUseCase,
  parkOpenIslandTabsUseCase,
  removeTabFromIslandUseCase,
  reorderIslandTabsUseCase,
  restoreIslandUseCase,
  updateIslandUseCase,
} from '../../db/useCases/islands';
import type { IslandWithTabs } from '../../hooks/useIslands';
import { ISLAND_COLOR_TOKENS } from './CaptureTabsSheet';

interface IslandCardProps {
  island: IslandWithTabs;
  deviceId: string;
  highlighted?: boolean;
  adapter?: BrowserTabsAdapter;
  onFeedback: (message: string) => void;
}

function TabItemFavicon({ url }: { url: string | null }) {
  const [errored, setErrored] = useState(false);

  if (!url || errored) {
    return <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />;
  }

  return (
    <img
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setErrored(true)}
      className="h-3.5 w-3.5 shrink-0 rounded-chip object-contain"
    />
  );
}

export function IslandCard({
  island,
  deviceId,
  highlighted = false,
  adapter = webExtensionTabsAdapter,
  onFeedback,
}: IslandCardProps) {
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

  useEffect(() => {
    if (highlighted) {
      setExpanded(true);
    }
  }, [highlighted]);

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
      const result = await parkOpenIslandTabsUseCase(atollDb, adapter, island.id);
      onFeedback(
        result.closedCount > 0
          ? `${result.closedCount} ${result.closedCount === 1 ? 'aba estacionada' : 'abas estacionadas'} em "${island.name}".`
          : `"${island.name}" marcada como estacionada.`,
      );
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

  const handleSaveActiveTab = async () => {
    const activeTab = await adapter.getActiveTab();
    if (!activeTab) {
      onFeedback('Nenhuma aba web ativa nesta janela.');
      return;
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

  const tabCountLabel = `${island.tabs.length} ${island.tabs.length === 1 ? 'aba' : 'abas'}`;
  const statusLabel = island.status === 'active' ? 'Ativa' : 'Estacionada';

  return (
    <article
      className={`atoll-card rounded-card border bg-surface p-card transition-colors ${
        highlighted ? 'border-border-focus' : 'border-border'
      }`}
    >
      {/* Header Row */}
      <div className="flex items-start justify-between gap-2">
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

      {/* Expanded Tabs List */}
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
          ) : (
            <ul className="flex flex-col gap-1">
              {island.tabs.map((tab, index) => (
                <li
                  key={tab.id}
                  className="group flex items-center gap-1.5 rounded-btn border border-border bg-bg px-2 py-1.5 transition-colors hover:border-border-focus"
                >
                  <button
                    type="button"
                    onClick={() => void handleOpenSingleTab(tab)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left focus-visible:outline-none"
                  >
                    <TabItemFavicon url={tab.faviconUrl} />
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
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </article>
  );
}
