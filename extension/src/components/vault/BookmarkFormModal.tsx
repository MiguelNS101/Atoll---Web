import { BookmarkPlus, Globe, Star, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
} from '../../browser/tabsAdapter';
import { atollDb } from '../../db/atollDb';
import { saveBookmarkUseCase } from '../../db/useCases/saveBookmark';
import { useTheme } from '../../theme/ThemeProvider';

interface BookmarkFormModalProps {
  existingFolders: readonly string[];
  adapter?: BrowserTabsAdapter;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function BookmarkFormModal({
  existingFolders,
  adapter = webExtensionTabsAdapter,
  onClose,
  onSaved,
}: BookmarkFormModalProps) {
  const { theme } = useTheme();
  const [url, setUrl] = useState<string>('');
  const [title, setTitle] = useState<string>('');
  const [folderPath, setFolderPath] = useState<string>('');
  const [tagsText, setTagsText] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isFavorite, setIsFavorite] = useState<boolean>(false);
  const [faviconUrl, setFaviconUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const handleFillFromActiveTab = async () => {
    setError(null);
    const activeTab = await adapter.getActiveTab();
    if (!activeTab) {
      setError('Nenhuma aba web (http/https) ativa nesta janela.');
      return;
    }
    setUrl(activeTab.url);
    if (activeTab.title.trim().length > 0) {
      setTitle(activeTab.title);
    }
    setFaviconUrl(activeTab.faviconUrl);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (url.trim().length === 0) {
      setError('Informe uma URL válida.');
      return;
    }

    const parsedTags = tagsText
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

    setSubmitting(true);
    try {
      const result = await saveBookmarkUseCase(atollDb, {
        rawUrl: url.trim(),
        title: title.trim() || undefined,
        folderPath: folderPath.trim() || undefined,
        tags: parsedTags.length > 0 ? parsedTags : undefined,
        notes: notes.trim(),
        faviconUrl,
        isFavorite,
      });

      const statusText =
        result.status === 'created'
          ? `Link salvo em "${result.bookmark.folderPath}".`
          : `Link mesclado em "${result.bookmark.folderPath}" (duplicata evitada).`;

      onSaved(statusText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'URL inválida ou erro ao salvar.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Novo favorito"
      className="atoll-card flex flex-col gap-list-gap rounded-card border border-border-focus bg-surface p-card"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <BookmarkPlus className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h3 className="atoll-heading atoll-label truncate text-sm text-text-primary">
            {theme.chrome.terminalChrome ? theme.chrome.commandPrefix : ''}
            Novo link
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar formulário"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-btn border border-border bg-surface-elevated text-text-muted hover:border-border-focus hover:text-text-primary"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => void handleFillFromActiveTab()}
        className="atoll-label inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-primary transition-colors hover:border-border-focus whitespace-nowrap"
      >
        <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Preencher com aba ativa
      </button>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-2">
        <label className="flex flex-col gap-1 text-xs">
          <span className="atoll-label text-[11px] text-text-muted">URL *</span>
          <input
            type="text"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://exemplo.com/artigo"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="atoll-label text-[11px] text-text-muted">
            Título (opcional — inferido pela URL se vazio)
          </span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Título do favorito"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="atoll-label text-[11px] text-text-muted">
            Pasta (opcional — Smart Organizer decide se vazio)
          </span>
          <input
            type="text"
            list="atoll-folder-suggestions"
            value={folderPath}
            onChange={(e) => setFolderPath(e.target.value)}
            placeholder="Ex: Trabalho/Dev/Android"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
          />
          <datalist id="atoll-folder-suggestions">
            {existingFolders.map((path) => (
              <option key={path} value={path} />
            ))}
          </datalist>
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="atoll-label text-[11px] text-text-muted">
            Tags extras (separadas por vírgula)
          </span>
          <input
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="kotlin, offline, referencia"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="atoll-label text-[11px] text-text-muted">Notas</span>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Anotações rápidas..."
            className="w-full resize-none rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-btn border border-border bg-surface-elevated px-2.5 py-1.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-text-primary">
            <Star className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Fixar favorito
          </span>
          <input
            type="checkbox"
            checked={isFavorite}
            onChange={(e) => setIsFavorite(e.target.checked)}
            className="h-4 w-4 accent-primary"
          />
        </label>

        {error ? (
          <p role="alert" className="text-xs text-error">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="atoll-label min-h-[34px] rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary hover:border-border-focus whitespace-nowrap"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="atoll-label min-h-[34px] rounded-btn bg-primary px-3.5 py-1.5 text-xs text-on-primary hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
          >
            {submitting ? 'Salvando...' : 'Salvar'}
          </button>
        </div>
      </form>
    </div>
  );
}
