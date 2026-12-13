import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bookmark as BookmarkIcon,
  ExternalLink,
  Globe,
  Layers,
  Search,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import type { Bookmark, ColorToken, Island, IslandTab } from '../../core/types';
import { searchAllEntities } from '../../core/vaultQueries';
import { atollDb } from '../../db/atollDb';
import { restoreIslandUseCase } from '../../db/useCases/islands';
import { useTheme } from '../../theme/ThemeProvider';

interface CommandPaletteProps {
  isOpen: boolean;
  adapter?: BrowserTabsAdapter;
  onClose: () => void;
  onSelectIsland: (islandId: string, feedbackMessage?: string) => void;
}

type PaletteEntry =
  | {
      kind: 'island';
      key: string;
      island: Island;
    }
  | {
      kind: 'island_tab';
      key: string;
      tab: IslandTab;
      islandName: string;
      islandColorToken: ColorToken;
    }
  | {
      kind: 'bookmark';
      key: string;
      bookmark: Bookmark;
    };

export function CommandPalette({
  isOpen,
  adapter = webExtensionTabsAdapter,
  onClose,
  onSelectIsland,
}: CommandPaletteProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const dbSnapshot = useLiveQuery(
    async () => {
      if (!isOpen) return null;
      const [islands, islandTabs, bookmarks] = await Promise.all([
        atollDb.islands.toArray(),
        atollDb.islandTabs.toArray(),
        atollDb.bookmarks.toArray(),
      ]);
      return { islands, islandTabs, bookmarks };
    },
    [isOpen],
  );

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [isOpen]);

  const entries = useMemo<PaletteEntry[]>(() => {
    if (!dbSnapshot) return [];

    const trimmed = query.trim();
    if (trimmed.length === 0) {
      // Recent 5 items across active island tabs and bookmarks
      const activeIslandMap = new Map<string, Island>(
        dbSnapshot.islands
          .filter((i) => i.deletedAt === null)
          .map((i) => [i.id, i]),
      );

      const recentCombined: Array<{ updatedAt: number; entry: PaletteEntry }> = [];

      for (const tab of dbSnapshot.islandTabs) {
        if (tab.deletedAt !== null) continue;
        const parent = activeIslandMap.get(tab.islandId);
        if (!parent) continue;
        recentCombined.push({
          updatedAt: tab.updatedAt,
          entry: {
            kind: 'island_tab',
            key: `tab:${tab.id}`,
            tab,
            islandName: parent.name,
            islandColorToken: parent.colorToken,
          },
        });
      }

      for (const bookmark of dbSnapshot.bookmarks) {
        if (bookmark.deletedAt !== null) continue;
        recentCombined.push({
          updatedAt: bookmark.updatedAt,
          entry: {
            kind: 'bookmark',
            key: `bm:${bookmark.id}`,
            bookmark,
          },
        });
      }

      return recentCombined
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 5)
        .map((item) => item.entry);
    }

    const result = searchAllEntities(trimmed, dbSnapshot);
    const flat: PaletteEntry[] = [];

    for (const island of result.islands) {
      flat.push({ kind: 'island', key: `island:${island.id}`, island });
    }
    for (const match of result.islandTabs) {
      flat.push({
        kind: 'island_tab',
        key: `tab:${match.tab.id}`,
        tab: match.tab,
        islandName: match.islandName,
        islandColorToken: match.islandColorToken,
      });
    }
    for (const bookmark of result.bookmarks) {
      flat.push({ kind: 'bookmark', key: `bm:${bookmark.id}`, bookmark });
    }

    return flat;
  }, [dbSnapshot, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, entries.length]);

  if (!isOpen) {
    return null;
  }

  const executeEntry = async (entry: PaletteEntry) => {
    if (entry.kind === 'island') {
      onClose();
      onSelectIsland(entry.island.id);
      return;
    }

    if (entry.kind === 'island_tab') {
      onClose();
      await adapter.openTab(entry.tab.url, { active: true });
      return;
    }

    onClose();
    await adapter.openTab(entry.bookmark.url, { active: true });
  };

  const handleQuickRestoreIsland = async (island: Island) => {
    onClose();
    const res = await restoreIslandUseCase(atollDb, adapter, island.id);
    onSelectIsland(
      island.id,
      `${res.openedCount} ${res.openedCount === 1 ? 'aba restaurada' : 'abas restauradas'} em "${island.name}".`,
    );
  };

  const handleKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (entries.length > 0) {
        setActiveIndex((prev) => (prev + 1) % entries.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (entries.length > 0) {
        setActiveIndex((prev) => (prev - 1 + entries.length) % entries.length);
      }
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      const target = entries[activeIndex];
      if (target) {
        void executeEntry(target);
      }
    }
  };

  const isEmptyQuery = query.trim().length === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Busca global do Atoll"
      onClick={onClose}
      onKeyDown={handleKeyDown}
      className="fixed inset-0 z-50 flex items-start justify-center bg-bg/80 p-3 pt-10 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="atoll-card flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-card border border-border-focus bg-surface"
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-2 border-b border-border px-3 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={theme.chrome.searchPlaceholder}
            aria-label="Buscar em ilhas, abas e biblioteca"
            className="min-w-0 flex-1 bg-transparent text-xs text-text-primary placeholder:text-text-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca global"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-btn text-text-muted hover:bg-surface-elevated hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto p-2">
          <p className="atoll-label mb-1.5 px-1.5 text-[11px] text-text-muted">
            {isEmptyQuery
              ? 'Recentes (abas e favoritos)'
              : `${entries.length} ${entries.length === 1 ? 'resultado' : 'resultados'}`}
          </p>

          {entries.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-text-muted">
              {isEmptyQuery
                ? 'Nenhum item salvo ainda. Capture abas ou salve links na Biblioteca.'
                : 'Nenhum resultado encontrado em Ilhas, Abas ou Biblioteca.'}
            </p>
          ) : (
            <ul role="listbox" className="flex flex-col gap-1">
              {entries.map((entry, idx) => {
                const isActive = idx === activeIndex;
                const rowClass = `flex w-full items-center gap-2 rounded-btn border px-2 py-2 text-left text-xs transition-colors ${
                  isActive
                    ? 'border-border-focus bg-surface-elevated'
                    : 'border-transparent hover:bg-surface-elevated'
                }`;

                if (entry.kind === 'island') {
                  return (
                    <li key={entry.key} role="option" aria-selected={isActive}>
                      <div className={rowClass}>
                        <button
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => void executeEntry(entry)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 shrink-0 rounded-chip"
                            style={{
                              backgroundColor: `var(--atoll-island-${entry.island.colorToken})`,
                            }}
                          />
                          <Layers className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <p className="atoll-heading truncate text-text-primary">
                              {entry.island.name}
                            </p>
                            <p className="text-[11px] text-text-muted">
                              Ilha · {entry.island.status === 'active' ? 'Ativa' : 'Estacionada'}
                            </p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleQuickRestoreIsland(entry.island)}
                          title="Restaurar ilha"
                          className="atoll-label inline-flex shrink-0 items-center gap-1 rounded-btn border border-border bg-surface px-2 py-1 text-[11px] text-primary hover:border-border-focus whitespace-nowrap"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          Restaurar
                        </button>
                      </div>
                    </li>
                  );
                }

                if (entry.kind === 'island_tab') {
                  return (
                    <li key={entry.key} role="option" aria-selected={isActive}>
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => void executeEntry(entry)}
                        className={rowClass}
                      >
                        <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-text-primary">{entry.tab.title}</p>
                          <p className="truncate text-[11px] text-text-muted">{entry.tab.domain}</p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-chip border border-border bg-surface px-2 py-0.5 text-[10px] text-text-primary whitespace-nowrap">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 rounded-chip"
                            style={{
                              backgroundColor: `var(--atoll-island-${entry.islandColorToken})`,
                            }}
                          />
                          {entry.islandName}
                        </span>
                      </button>
                    </li>
                  );
                }

                return (
                  <li key={entry.key} role="option" aria-selected={isActive}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => void executeEntry(entry)}
                      className={rowClass}
                    >
                      <BookmarkIcon
                        className="h-3.5 w-3.5 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-text-primary">{entry.bookmark.title}</p>
                        <p className="truncate text-[11px] text-text-muted">
                          {entry.bookmark.domain} · {entry.bookmark.folderPath}
                          {entry.bookmark.tags.length > 0
                            ? ` · #${entry.bookmark.tags.slice(0, 2).join(' #')}`
                            : ''}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Keyboard Hints Footer */}
        <div className="flex items-center justify-between border-t border-border bg-surface-elevated px-3 py-1.5 text-[11px] text-text-muted">
          <span>↑↓ navegar · Enter abrir</span>
          <span>Esc fechar</span>
        </div>
      </div>
    </div>
  );
}
