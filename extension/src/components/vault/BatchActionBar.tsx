import { FolderInput, Tag, Trash2, X } from 'lucide-react';
import { useState } from 'react';

interface BatchActionBarProps {
  selectedCount: number;
  totalFilteredCount: number;
  existingFolders: readonly string[];
  onSelectAllFiltered: () => void;
  onMoveFolder: (targetFolderPath: string) => Promise<void>;
  onAddTag: (tags: string[]) => Promise<void>;
  onDeleteSelected: () => Promise<void>;
  onCancelSelection: () => void;
}

export function BatchActionBar({
  selectedCount,
  totalFilteredCount,
  existingFolders,
  onSelectAllFiltered,
  onMoveFolder,
  onAddTag,
  onDeleteSelected,
  onCancelSelection,
}: BatchActionBarProps) {
  const [activeAction, setActiveAction] = useState<'none' | 'move' | 'tag'>('none');
  const [folderInput, setFolderInput] = useState<string>('');
  const [tagInput, setTagInput] = useState<string>('');
  const [confirmDelete, setConfirmDelete] = useState<boolean>(false);

  if (selectedCount === 0) {
    return null;
  }

  const handleConfirmMove = async () => {
    if (folderInput.trim().length === 0) return;
    await onMoveFolder(folderInput.trim());
    setFolderInput('');
    setActiveAction('none');
  };

  const handleConfirmTag = async () => {
    const tags = tagInput
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (tags.length === 0) return;
    await onAddTag(tags);
    setTagInput('');
    setActiveAction('none');
  };

  const handleDeleteClick = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setConfirmDelete(false);
    await onDeleteSelected();
  };

  return (
    <div className="atoll-card sticky top-0 z-10 flex flex-col gap-2 rounded-card border border-border-focus bg-surface-elevated p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="atoll-heading atoll-label text-xs tabular-nums text-primary">
          {selectedCount} {selectedCount === 1 ? 'selecionado' : 'selecionados'}
        </span>

        <div className="flex items-center gap-1.5">
          {selectedCount < totalFilteredCount ? (
            <button
              type="button"
              onClick={onSelectAllFiltered}
              className="atoll-label text-[11px] text-primary hover:underline whitespace-nowrap"
            >
              Selecionar todos ({totalFilteredCount})
            </button>
          ) : null}

          <button
            type="button"
            onClick={onCancelSelection}
            aria-label="Cancelar seleção"
            className="inline-flex h-6 w-6 items-center justify-center rounded-btn text-text-muted hover:bg-surface hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            setActiveAction((prev) => (prev === 'move' ? 'none' : 'move'));
            setConfirmDelete(false);
          }}
          className="atoll-label inline-flex items-center gap-1 rounded-btn border border-border bg-surface px-2 py-1 text-xs text-text-primary hover:border-border-focus whitespace-nowrap"
        >
          <FolderInput className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          Mover pasta
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveAction((prev) => (prev === 'tag' ? 'none' : 'tag'));
            setConfirmDelete(false);
          }}
          className="atoll-label inline-flex items-center gap-1 rounded-btn border border-border bg-surface px-2 py-1 text-xs text-text-primary hover:border-border-focus whitespace-nowrap"
        >
          <Tag className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          + Tag
        </button>

        <button
          type="button"
          onClick={() => void handleDeleteClick()}
          className={`atoll-label inline-flex items-center gap-1 rounded-btn border px-2 py-1 text-xs whitespace-nowrap ${
            confirmDelete
              ? 'border-error bg-surface text-error'
              : 'border-border bg-surface text-error hover:border-error'
          }`}
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          {confirmDelete ? 'Confirmar exclusão' : 'Excluir'}
        </button>
      </div>

      {activeAction === 'move' ? (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            list="atoll-batch-folders"
            value={folderInput}
            onChange={(e) => setFolderInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleConfirmMove();
            }}
            placeholder="Destino (ex: Trabalho/Frontend)"
            className="min-w-0 flex-1 rounded-input border border-border bg-bg px-2 py-1 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          />
          <datalist id="atoll-batch-folders">
            {existingFolders.map((path) => (
              <option key={path} value={path} />
            ))}
          </datalist>
          <button
            type="button"
            onClick={() => void handleConfirmMove()}
            className="atoll-label rounded-btn bg-primary px-2.5 py-1 text-xs text-on-primary whitespace-nowrap"
          >
            Mover
          </button>
        </div>
      ) : null}

      {activeAction === 'tag' ? (
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleConfirmTag();
            }}
            placeholder="Tags (ex: urgente, review)"
            className="min-w-0 flex-1 rounded-input border border-border bg-bg px-2 py-1 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleConfirmTag()}
            className="atoll-label rounded-btn bg-primary px-2.5 py-1 text-xs text-on-primary whitespace-nowrap"
          >
            Aplicar
          </button>
        </div>
      ) : null}
    </div>
  );
}
