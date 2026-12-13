import {
  Check,
  Copy,
  FileText,
  Globe,
  Pencil,
  Star,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import type { Bookmark } from '../../core/types';
import { atollDb } from '../../db/atollDb';
import {
  deleteBookmarkUseCase,
  toggleBookmarkFavoriteUseCase,
  updateBookmarkUseCase,
} from '../../db/useCases/bookmarks';

interface BookmarkCardProps {
  bookmark: Bookmark;
  existingFolders: readonly string[];
  selectionMode: boolean;
  isSelected: boolean;
  adapter?: BrowserTabsAdapter;
  onToggleSelect: (bookmarkId: string) => void;
  onFeedback: (message: string) => void;
}

function BookmarkFavicon({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false);

  if (!url || failed) {
    return <Globe className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />;
  }

  return (
    <img
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-4 w-4 shrink-0 rounded-chip object-contain"
    />
  );
}

export function BookmarkCard({
  bookmark,
  existingFolders,
  selectionMode,
  isSelected,
  adapter = webExtensionTabsAdapter,
  onToggleSelect,
  onFeedback,
}: BookmarkCardProps) {
  const [editing, setEditing] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  const [editTitle, setEditTitle] = useState<string>(bookmark.title);
  const [editFolder, setEditFolder] = useState<string>(bookmark.folderPath);
  const [editTags, setEditTags] = useState<string>(bookmark.tags.join(', '));
  const [editNotes, setEditNotes] = useState<string>(bookmark.notes);
  const [editFavorite, setEditFavorite] = useState<boolean>(bookmark.isFavorite);

  useEffect(() => {
    if (!editing) {
      setEditTitle(bookmark.title);
      setEditFolder(bookmark.folderPath);
      setEditTags(bookmark.tags.join(', '));
      setEditNotes(bookmark.notes);
      setEditFavorite(bookmark.isFavorite);
    }
  }, [bookmark, editing]);

  const handleOpen = async () => {
    if (selectionMode) {
      onToggleSelect(bookmark.id);
      return;
    }
    await adapter.openTab(bookmark.url, { active: true });
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(bookmark.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      onFeedback('Não foi possível copiar a URL.');
    }
  };

  const handleToggleFavorite = async () => {
    await toggleBookmarkFavoriteUseCase(atollDb, bookmark.id);
  };

  const handleSaveEdit = async () => {
    const parsedTags = editTags
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);

    await updateBookmarkUseCase(atollDb, bookmark.id, {
      title: editTitle,
      folderPath: editFolder,
      tags: parsedTags,
      notes: editNotes,
      isFavorite: editFavorite,
    });
    setEditing(false);
    onFeedback('Favorito atualizado.');
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    await deleteBookmarkUseCase(atollDb, bookmark.id);
    onFeedback('Favorito removido.');
  };

  const handleEditKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setEditing(false);
    }
  };

  const hasNotes = bookmark.notes.trim().length > 0;

  return (
    <article
      className={`atoll-card rounded-card border bg-surface p-card transition-colors ${
        isSelected ? 'border-border-focus bg-surface-elevated' : 'border-border'
      }`}
    >
      {/* Main Row */}
      <div className="flex items-start gap-2">
        {selectionMode ? (
          <input
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect(bookmark.id)}
            aria-label={`Selecionar ${bookmark.title}`}
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
          />
        ) : null}

        <button
          type="button"
          onClick={() => void handleOpen()}
          className="flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:outline-none"
        >
          <div className="mt-0.5">
            <BookmarkFavicon url={bookmark.faviconUrl} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="atoll-heading truncate text-sm text-text-primary">
              {bookmark.title}
            </p>
            <p className="mt-0.5 truncate text-xs text-text-muted">
              {bookmark.domain} · {bookmark.folderPath}
            </p>
          </div>
        </button>

        {/* Quick Actions */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => void handleToggleFavorite()}
            title={bookmark.isFavorite ? 'Desafixar favorito' : 'Fixar favorito'}
            aria-label={bookmark.isFavorite ? 'Desafixar favorito' : 'Fixar favorito'}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-btn transition-colors hover:bg-surface-elevated ${
              bookmark.isFavorite ? 'text-primary' : 'text-text-muted hover:text-text-primary'
            }`}
          >
            <Star
              className="h-3.5 w-3.5"
              fill={bookmark.isFavorite ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={() => void handleCopyUrl()}
            title={copied ? 'URL copiada' : 'Copiar URL'}
            aria-label="Copiar URL"
            className="inline-flex h-7 w-7 items-center justify-center rounded-btn text-text-muted transition-colors hover:bg-surface-elevated hover:text-text-primary"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setEditing((prev) => !prev);
              setConfirmDelete(false);
            }}
            title="Editar favorito"
            aria-label="Editar favorito"
            className="inline-flex h-7 w-7 items-center justify-center rounded-btn text-text-muted transition-colors hover:bg-surface-elevated hover:text-text-primary"
          >
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {confirmDelete ? (
            <button
              type="button"
              onClick={() => void handleDelete()}
              className="atoll-label rounded-btn border border-error bg-surface-elevated px-1.5 py-0.5 text-[11px] text-error whitespace-nowrap"
            >
              Excluir?
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleDelete()}
              title="Excluir favorito"
              aria-label="Excluir favorito"
              className="inline-flex h-7 w-7 items-center justify-center rounded-btn text-text-muted transition-colors hover:bg-surface-elevated hover:text-error"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Tags & Notes Metadata */}
      {(bookmark.tags.length > 0 || hasNotes) && !editing ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {bookmark.tags.map((tag) => (
            <span
              key={tag}
              className="atoll-label rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-text-muted"
            >
              #{tag}
            </span>
          ))}
          {hasNotes ? (
            <span
              title={bookmark.notes}
              className="inline-flex items-center gap-1 text-[11px] text-secondary"
            >
              <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate max-w-[160px]">{bookmark.notes}</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Inline Editor */}
      {editing ? (
        <div
          onKeyDown={handleEditKeyDown}
          className="mt-2.5 flex flex-col gap-2 border-t border-border pt-2.5"
        >
          <input
            type="text"
            value={editTitle}
            onChange={(e) => setEditTitle(e.target.value)}
            aria-label="Título"
            placeholder="Título"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          />

          <input
            type="text"
            list={`atoll-edit-folders-${bookmark.id}`}
            value={editFolder}
            onChange={(e) => setEditFolder(e.target.value)}
            aria-label="Pasta"
            placeholder="Pasta (ex: Trabalho/Dev)"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          />
          <datalist id={`atoll-edit-folders-${bookmark.id}`}>
            {existingFolders.map((path) => (
              <option key={path} value={path} />
            ))}
          </datalist>

          <input
            type="text"
            value={editTags}
            onChange={(e) => setEditTags(e.target.value)}
            aria-label="Tags"
            placeholder="Tags separadas por vírgula"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          />

          <textarea
            rows={2}
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            aria-label="Notas"
            placeholder="Notas..."
            className="w-full resize-none rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          />

          <div className="flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-text-primary">
              <input
                type="checkbox"
                checked={editFavorite}
                onChange={(e) => setEditFavorite(e.target.checked)}
                className="h-3.5 w-3.5 accent-primary"
              />
              Favorito
            </label>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="atoll-label rounded-btn border border-border bg-surface-elevated px-2.5 py-1 text-xs text-text-muted hover:text-text-primary"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEdit()}
                className="atoll-label rounded-btn bg-primary px-3 py-1 text-xs text-on-primary hover:opacity-90"
              >
                Salvar
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}
