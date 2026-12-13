import {
  Bookmark as BookmarkIcon,
  CheckSquare,
  Globe,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import { normalizeSearchText } from '../../core/vaultQueries';
import { atollDb } from '../../db/atollDb';
import {
  batchAddTagsToBookmarksUseCase,
  batchDeleteBookmarksUseCase,
  batchMoveBookmarksUseCase,
} from '../../db/useCases/bookmarks';
import { openFolderAsIslandUseCase } from '../../db/useCases/islandBookmarkBridge';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import { useVaultData } from '../../hooks/useVault';
import { useTheme } from '../../theme/ThemeProvider';
import { BatchActionBar } from './BatchActionBar';
import { BookmarkCard } from './BookmarkCard';
import { BookmarkFormModal } from './BookmarkFormModal';
import { FolderTreeFilter } from './FolderTreeFilter';

type VaultViewMode = 'folders' | 'domains' | 'tags';

interface VaultViewProps {
  deviceId: string;
  adapter?: BrowserTabsAdapter;
  onNavigateToIsland?: (islandId: string, feedbackMessage: string) => void;
  onOpenSettings?: () => void;
}

export function VaultView({
  deviceId,
  adapter = webExtensionTabsAdapter,
  onNavigateToIsland,
  onOpenSettings,
}: VaultViewProps) {
  const { theme } = useTheme();
  const { bookmarks, folderTree, folderPaths, domains, tags } = useVaultData(atollDb);

  const [viewMode, setViewMode] = useState<VaultViewMode>('folders');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [favoritesOnly, setFavoritesOnly] = useState<boolean>(false);

  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedDomain, setSelectedDomain] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const [showNewModal, setShowNewModal] = useState<boolean>(false);
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [feedback, setFeedback] = useState<string | null>(null);

  const filteredBookmarks = useMemo(() => {
    const normalizedQuery = normalizeSearchText(searchQuery).trim();
    const queryTokens = normalizedQuery.length > 0 ? normalizedQuery.split(/\s+/) : [];

    return bookmarks.filter((bookmark) => {
      if (favoritesOnly && !bookmark.isFavorite) {
        return false;
      }

      if (viewMode === 'folders' && selectedFolder !== null) {
        const inFolder =
          bookmark.folderPath === selectedFolder ||
          bookmark.folderPath.startsWith(`${selectedFolder}/`);
        if (!inFolder) return false;
      }

      if (viewMode === 'domains' && selectedDomain !== null) {
        if (bookmark.domain.toLowerCase() !== selectedDomain) return false;
      }

      if (viewMode === 'tags' && selectedTag !== null) {
        if (!bookmark.tags.includes(selectedTag)) return false;
      }

      if (queryTokens.length > 0) {
        const haystack = normalizeSearchText(
          [
            bookmark.title,
            bookmark.url,
            bookmark.domain,
            bookmark.folderPath,
            bookmark.tags.join(' '),
            bookmark.notes,
          ].join(' '),
        );
        if (!queryTokens.every((token) => haystack.includes(token))) {
          return false;
        }
      }

      return true;
    });
  }, [
    bookmarks,
    favoritesOnly,
    viewMode,
    selectedFolder,
    selectedDomain,
    selectedTag,
    searchQuery,
  ]);

  const handleQuickSaveActiveTab = async () => {
    const activeTab = await adapter.getActiveTab();
    if (!activeTab) {
      setFeedback('Nenhuma aba web ativa nesta janela.');
      return;
    }

    const result = await saveBookmarkUseCase(atollDb, {
      rawUrl: activeTab.url,
      title: activeTab.title || undefined,
      faviconUrl: activeTab.faviconUrl,
    });

    setFeedback(
      result.status === 'created'
        ? `Aba ativa salva em "${result.bookmark.folderPath}".`
        : `Aba ativa já existia — tags mescladas em "${result.bookmark.folderPath}".`,
    );
  };

  const handleToggleSelectionMode = () => {
    setSelectionMode((prev) => {
      if (prev) {
        setSelectedIds(new Set());
      }
      return !prev;
    });
  };

  const handleToggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds(new Set(filteredBookmarks.map((b) => b.id)));
  };

  const handleBatchMove = async (targetFolderPath: string) => {
    const ids = Array.from(selectedIds);
    const count = await batchMoveBookmarksUseCase(atollDb, ids, targetFolderPath);
    setSelectedIds(new Set());
    setSelectionMode(false);
    setFeedback(`${count} ${count === 1 ? 'favorito movido' : 'favoritos movidos'} para "${targetFolderPath}".`);
  };

  const handleBatchAddTags = async (extraTags: string[]) => {
    const ids = Array.from(selectedIds);
    const count = await batchAddTagsToBookmarksUseCase(atollDb, ids, extraTags);
    setSelectedIds(new Set());
    setSelectionMode(false);
    setFeedback(`Tags adicionadas em ${count} ${count === 1 ? 'favorito' : 'favoritos'}.`);
  };

  const handleBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    const count = await batchDeleteBookmarksUseCase(atollDb, ids);
    setSelectedIds(new Set());
    setSelectionMode(false);
    setFeedback(`${count} ${count === 1 ? 'favorito removido' : 'favoritos removidos'}.`);
  };

  const handleOpenFolderAsIsland = async (folderPath: string) => {
    const result = await openFolderAsIslandUseCase(atollDb, adapter, folderPath, {
      includeSubfolders: true,
      openInBrowser: false,
      sourceDevice: deviceId,
    });

    const message = `Pasta "${folderPath}" aberta como ilha "${result.island.name}" (${result.tabCount} ${result.tabCount === 1 ? 'aba' : 'abas'}).`;
    if (onNavigateToIsland) {
      onNavigateToIsland(result.island.id, message);
    } else {
      setFeedback(message);
    }
  };

  return (
    <section className="flex flex-col gap-list-gap">
      {/* Search Input */}
      <div className="relative flex items-center">
        <Search
          className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-text-muted"
          aria-hidden="true"
        />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={theme.chrome.searchPlaceholder}
          aria-label="Buscar favoritos"
          className="w-full rounded-input border border-border bg-surface py-2 pl-8 pr-8 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
        />
        {searchQuery.length > 0 ? (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Limpar busca"
            className="absolute right-2 inline-flex h-5 w-5 items-center justify-center rounded-btn text-text-muted hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {/* Primary Action Strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setShowNewModal((prev) => !prev)}
          className="atoll-label inline-flex min-h-[34px] items-center gap-1 rounded-btn bg-primary px-2.5 py-1 text-xs text-on-primary transition-opacity hover:opacity-90 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Novo link
        </button>

        <button
          type="button"
          onClick={() => void handleQuickSaveActiveTab()}
          className="atoll-label inline-flex min-h-[34px] items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2.5 py-1 text-xs text-text-primary transition-colors hover:border-border-focus whitespace-nowrap"
        >
          <Globe className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          + Aba ativa
        </button>

        <button
          type="button"
          onClick={handleToggleSelectionMode}
          aria-pressed={selectionMode}
          className={`atoll-label inline-flex min-h-[34px] items-center gap-1 rounded-btn border px-2.5 py-1 text-xs transition-colors whitespace-nowrap ${
            selectionMode
              ? 'border-border-focus bg-surface-elevated text-primary'
              : 'border-border bg-surface text-text-muted hover:text-text-primary'
          }`}
        >
          <CheckSquare className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Selecionar
        </button>

        <button
          type="button"
          onClick={() => setFavoritesOnly((prev) => !prev)}
          aria-pressed={favoritesOnly}
          title="Filtrar apenas favoritos fixados"
          className={`atoll-label inline-flex min-h-[34px] items-center gap-1 rounded-btn border px-2.5 py-1 text-xs transition-colors whitespace-nowrap ${
            favoritesOnly
              ? 'border-border-focus bg-surface-elevated text-primary'
              : 'border-border bg-surface text-text-muted hover:text-text-primary'
          }`}
        >
          <Star
            className="h-3.5 w-3.5 shrink-0"
            fill={favoritesOnly ? 'currentColor' : 'none'}
            aria-hidden="true"
          />
          Só fixados
        </button>
      </div>

      {/* Feedback Banner */}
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
            onClick={() => setFeedback(null)}
            aria-label="Dispensar aviso"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-btn text-text-muted hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* New Bookmark Modal */}
      {showNewModal ? (
        <BookmarkFormModal
          existingFolders={folderPaths}
          adapter={adapter}
          onClose={() => setShowNewModal(false)}
          onSaved={(msg) => {
            setShowNewModal(false);
            setFeedback(msg);
          }}
        />
      ) : null}

      {/* 3-View Segmented Control */}
      <div
        role="tablist"
        aria-label="Modos de navegação da biblioteca"
        className="grid grid-cols-3 gap-1 rounded-btn border border-border bg-surface-elevated p-1"
      >
        {(
          [
            { id: 'folders', label: 'Pastas' },
            { id: 'domains', label: 'Domínios' },
            { id: 'tags', label: 'Smart Tags' },
          ] as const
        ).map((tab) => {
          const active = viewMode === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setViewMode(tab.id)}
              className={`atoll-label rounded-btn px-2 py-1.5 text-xs transition-colors whitespace-nowrap ${
                active
                  ? 'border border-border-focus bg-surface text-primary'
                  : 'border border-transparent text-text-muted hover:text-text-primary'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Active View Filter Section */}
      {bookmarks.length > 0 && viewMode === 'folders' ? (
        <FolderTreeFilter
          nodes={folderTree}
          selectedFolder={selectedFolder}
          totalBookmarks={bookmarks.length}
          onSelectFolder={setSelectedFolder}
          onOpenFolderAsIsland={(path) => void handleOpenFolderAsIsland(path)}
        />
      ) : null}

      {bookmarks.length > 0 && viewMode === 'domains' ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-card border border-border bg-surface p-2">
          <button
            type="button"
            onClick={() => setSelectedDomain(null)}
            className={`atoll-label rounded-chip border px-2.5 py-1 text-xs transition-colors ${
              selectedDomain === null
                ? 'border-border-focus bg-surface-elevated text-primary'
                : 'border-border bg-bg text-text-muted hover:text-text-primary'
            }`}
          >
            Todos ({bookmarks.length})
          </button>
          {domains.map((entry) => {
            const active = selectedDomain === entry.domain;
            return (
              <button
                key={entry.domain}
                type="button"
                onClick={() =>
                  setSelectedDomain(active ? null : entry.domain)
                }
                className={`rounded-chip border px-2.5 py-1 text-xs tabular-nums transition-colors ${
                  active
                    ? 'border-border-focus bg-surface-elevated text-primary'
                    : 'border-border bg-bg text-text-primary hover:border-border-focus'
                }`}
              >
                {entry.domain} ({entry.count})
              </button>
            );
          })}
        </div>
      ) : null}

      {bookmarks.length > 0 && viewMode === 'tags' ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-card border border-border bg-surface p-2">
          <button
            type="button"
            onClick={() => setSelectedTag(null)}
            className={`atoll-label rounded-chip border px-2.5 py-1 text-xs transition-colors ${
              selectedTag === null
                ? 'border-border-focus bg-surface-elevated text-primary'
                : 'border-border bg-bg text-text-muted hover:text-text-primary'
            }`}
          >
            Todas ({tags.length})
          </button>
          {tags.map((entry) => {
            const active = selectedTag === entry.tag;
            return (
              <button
                key={entry.tag}
                type="button"
                onClick={() => setSelectedTag(active ? null : entry.tag)}
                className={`atoll-label rounded-chip border px-2.5 py-1 text-xs tabular-nums transition-colors ${
                  active
                    ? 'border-border-focus bg-surface-elevated text-primary'
                    : 'border-border bg-bg text-text-primary hover:border-border-focus'
                }`}
              >
                #{entry.tag} ({entry.count})
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Contextual Batch Action Bar */}
      <BatchActionBar
        selectedCount={selectedIds.size}
        totalFilteredCount={filteredBookmarks.length}
        existingFolders={folderPaths}
        onSelectAllFiltered={handleSelectAllFiltered}
        onMoveFolder={handleBatchMove}
        onAddTag={handleBatchAddTags}
        onDeleteSelected={handleBatchDelete}
        onCancelSelection={() => {
          setSelectedIds(new Set());
          setSelectionMode(false);
        }}
      />

      {/* Results Header */}
      <div className="flex items-center justify-between text-xs text-text-muted">
        <span className="atoll-label">
          {filteredBookmarks.length} de {bookmarks.length}{' '}
          {bookmarks.length === 1 ? 'favorito' : 'favoritos'}
        </span>
      </div>

      {/* Bookmarks List or Clean Empty State */}
      {bookmarks.length === 0 ? (
        <div className="atoll-card flex flex-col items-start gap-2.5 rounded-card border border-border bg-surface p-card">
          <div className="flex h-9 w-9 items-center justify-center rounded-btn bg-surface-elevated text-primary">
            <BookmarkIcon className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <p className="atoll-heading text-sm text-text-primary">
              Biblioteca limpa (0 favoritos)
            </p>
            <p className="text-xs text-text-muted">
              Adicione um novo link, salve a aba ativa em um clique ou importe seus favoritos
              existentes em HTML Netscape / JSON na aba Ajustes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="atoll-label inline-flex min-h-[32px] items-center gap-1 rounded-btn bg-primary px-2.5 py-1 text-xs text-on-primary transition-opacity hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Novo link
            </button>
            {onOpenSettings ? (
              <button
                type="button"
                onClick={onOpenSettings}
                className="atoll-label inline-flex min-h-[32px] items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2.5 py-1 text-xs text-text-primary transition-colors hover:border-border-focus"
              >
                Importar HTML em Ajustes
              </button>
            ) : null}
          </div>
        </div>
      ) : filteredBookmarks.length === 0 ? (
        <div className="atoll-card rounded-card border border-border bg-surface p-card text-xs text-text-muted">
          Nenhum favorito corresponde aos filtros ativos.
        </div>
      ) : (
        <div className="flex flex-col gap-list-gap">
          {filteredBookmarks.map((bookmark) => (
            <BookmarkCard
              key={bookmark.id}
              bookmark={bookmark}
              existingFolders={folderPaths}
              selectionMode={selectionMode}
              isSelected={selectedIds.has(bookmark.id)}
              adapter={adapter}
              onToggleSelect={handleToggleSelectId}
              onFeedback={(msg) => setFeedback(msg)}
            />
          ))}
        </div>
      )}
    </section>
  );
}
