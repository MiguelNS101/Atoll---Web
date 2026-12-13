import { Check, Globe, Layers, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  getExtensionBrowserApi,
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
  type OpenBrowserTab,
} from '../../browser/tabsAdapter';
import type { ColorToken, Island } from '../../core/types';
import { atollDb } from '../../db/atollDb';
import { captureAndParkTabsUseCase } from '../../db/useCases/islands';
import { useTheme } from '../../theme/ThemeProvider';

export const ISLAND_COLOR_TOKENS: readonly ColorToken[] = [
  'blue',
  'purple',
  'green',
  'orange',
  'red',
  'cyan',
  'pink',
  'yellow',
];

const COLOR_LABELS: Record<ColorToken, string> = {
  blue: 'Azul',
  purple: 'Roxo',
  green: 'Verde',
  orange: 'Laranja',
  red: 'Vermelho',
  cyan: 'Ciano',
  pink: 'Rosa',
  yellow: 'Amarelo',
};

interface CaptureTabsSheetProps {
  islands: readonly Island[];
  deviceId: string;
  adapter?: BrowserTabsAdapter;
  onClose: () => void;
  onCaptured: (message: string) => void;
}

function TabFavicon({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false);

  if (!url || failed) {
    return <Globe className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden="true" />;
  }

  return (
    <img
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-3.5 w-3.5 shrink-0 rounded-chip object-contain"
    />
  );
}

export function CaptureTabsSheet({
  islands,
  deviceId,
  adapter = webExtensionTabsAdapter,
  onClose,
  onCaptured,
}: CaptureTabsSheetProps) {
  const { theme } = useTheme();
  const [openTabs, setOpenTabs] = useState<OpenBrowserTab[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [destinationMode, setDestinationMode] = useState<'new' | 'existing'>(
    islands.length > 0 ? 'new' : 'new',
  );
  const [newIslandName, setNewIslandName] = useState<string>('');
  const [newIslandColor, setNewIslandColor] = useState<ColorToken>('blue');
  const [existingIslandId, setExistingIslandId] = useState<string>(islands[0]?.id ?? '');
  const [closeAfterSave, setCloseAfterSave] = useState<boolean>(true);

  const loadOpenTabs = useCallback(
    async (preserveSelection: boolean) => {
      try {
        const tabs = await adapter.getCurrentWindowTabs();
        setOpenTabs(tabs);
        setSelectedIds((prev) => {
          if (!preserveSelection) {
            return new Set(tabs.map((t) => t.tabId));
          }
          const validIds = new Set(tabs.map((t) => t.tabId));
          const next = new Set<number>();
          for (const id of prev) {
            if (validIds.has(id)) {
              next.add(id);
            }
          }
          return next;
        });
      } catch {
        setOpenTabs([]);
      } finally {
        setLoading(false);
      }
    },
    [adapter],
  );

  useEffect(() => {
    void loadOpenTabs(false);

    const tabsEvents = getExtensionBrowserApi()?.tabs;

    const handleTabChange = () => {
      void loadOpenTabs(true);
    };

    tabsEvents?.onCreated?.addListener?.(handleTabChange);
    tabsEvents?.onRemoved?.addListener?.(handleTabChange);
    tabsEvents?.onUpdated?.addListener?.(handleTabChange);

    return () => {
      tabsEvents?.onCreated?.removeListener?.(handleTabChange);
      tabsEvents?.onRemoved?.removeListener?.(handleTabChange);
      tabsEvents?.onUpdated?.removeListener?.(handleTabChange);
    };
  }, [loadOpenTabs]);

  useEffect(() => {
    if (islands.length === 0 && destinationMode === 'existing') {
      setDestinationMode('new');
    } else if (!existingIslandId && islands[0]) {
      setExistingIslandId(islands[0].id);
    }
  }, [islands, destinationMode, existingIslandId]);

  const toggleTab = (tabId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) {
        next.delete(tabId);
      } else {
        next.add(tabId);
      }
      return next;
    });
  };

  const selectAll = () => {
    setSelectedIds(new Set(openTabs.map((t) => t.tabId)));
  };

  const selectOnlyActive = () => {
    const active = openTabs.find((t) => t.active);
    setSelectedIds(active ? new Set([active.tabId]) : new Set());
  };

  const handleConfirm = async () => {
    setError(null);
    const chosenTabs = openTabs.filter((t) => selectedIds.has(t.tabId));
    if (chosenTabs.length === 0) {
      setError('Selecione ao menos uma aba web para salvar.');
      return;
    }

    if (destinationMode === 'new' && newIslandName.trim().length === 0) {
      setError('Informe um nome para a nova ilha.');
      return;
    }

    if (destinationMode === 'existing' && !existingIslandId) {
      setError('Selecione uma ilha de destino.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await captureAndParkTabsUseCase(atollDb, adapter, {
        ...(destinationMode === 'new'
          ? {
              newIsland: {
                name: newIslandName.trim(),
                colorToken: newIslandColor,
              },
            }
          : { islandId: existingIslandId }),
        tabs: chosenTabs,
        closeAfterSave,
        sourceDevice: deviceId,
      });

      const totalProcessed = result.savedCount + result.updatedCount;
      const verb = closeAfterSave ? 'estacionadas' : 'salvas';
      const noun = totalProcessed === 1 ? 'aba' : 'abas';
      const verbSingular = closeAfterSave ? 'estacionada' : 'salva';
      const message = `${totalProcessed} ${noun} ${totalProcessed === 1 ? verbSingular : verb} em "${result.island.name}"`;

      onCaptured(message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao capturar abas.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedCount = openTabs.filter((t) => selectedIds.has(t.tabId)).length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Capturar abas abertas"
      className="atoll-card flex flex-col gap-list-gap rounded-card border border-border-focus bg-surface p-card"
    >
      {/* Sheet Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Layers className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h3 className="atoll-heading atoll-label truncate text-sm text-text-primary">
            {theme.chrome.terminalChrome ? theme.chrome.commandPrefix : ''}
            Capturar abas
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar captura"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-btn border border-border bg-surface-elevated text-text-muted transition-colors hover:border-border-focus hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Quick Selection Controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={selectAll}
            className="atoll-label rounded-btn border border-border bg-surface-elevated px-2 py-1 text-xs text-text-primary transition-colors hover:border-border-focus whitespace-nowrap"
          >
            Todas ({openTabs.length})
          </button>
          <button
            type="button"
            onClick={selectOnlyActive}
            className="atoll-label rounded-btn border border-border bg-surface-elevated px-2 py-1 text-xs text-text-primary transition-colors hover:border-border-focus whitespace-nowrap"
          >
            Apenas ativa
          </button>
        </div>
        <span className="text-xs tabular-nums text-text-muted whitespace-nowrap">
          {selectedCount} selecionada{selectedCount === 1 ? '' : 's'}
        </span>
      </div>

      {/* Open Tabs Checklist */}
      <div className="max-h-48 overflow-y-auto rounded-input border border-border bg-bg p-1.5">
        {loading ? (
          <p className="p-2 text-xs text-text-muted">Lendo abas da janela atual...</p>
        ) : openTabs.length === 0 ? (
          <p className="p-2 text-xs text-text-muted">
            Nenhuma aba web (http/https) aberta nesta janela.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {openTabs.map((tab) => {
              const checked = selectedIds.has(tab.tabId);
              return (
                <li key={tab.tabId}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-btn px-2 py-1.5 text-xs transition-colors hover:bg-surface-elevated">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTab(tab.tabId)}
                      className="h-3.5 w-3.5 shrink-0 accent-primary"
                    />
                    <TabFavicon url={tab.faviconUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-text-primary">
                        {tab.title || tab.url}
                      </p>
                      <p className="truncate text-[11px] text-text-muted">
                        {tab.url}
                      </p>
                    </div>
                    {tab.active ? (
                      <span className="atoll-label shrink-0 text-[10px] text-primary whitespace-nowrap">
                        ativa
                      </span>
                    ) : null}
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Destination Selector */}
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-1.5 rounded-btn bg-surface-elevated p-1">
          <button
            type="button"
            onClick={() => setDestinationMode('new')}
            className={`atoll-label rounded-btn px-2 py-1.5 text-xs transition-colors whitespace-nowrap ${
              destinationMode === 'new'
                ? 'bg-surface text-primary border border-border-focus'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            Nova Ilha
          </button>
          <button
            type="button"
            disabled={islands.length === 0}
            onClick={() => setDestinationMode('existing')}
            className={`atoll-label rounded-btn px-2 py-1.5 text-xs transition-colors whitespace-nowrap disabled:opacity-40 ${
              destinationMode === 'existing'
                ? 'bg-surface text-primary border border-border-focus'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            Ilha Existente
          </button>
        </div>

        {destinationMode === 'new' ? (
          <div className="flex flex-col gap-2">
            <input
              type="text"
              maxLength={80}
              value={newIslandName}
              onChange={(e) => setNewIslandName(e.target.value)}
              placeholder="Nome da ilha (ex: Estudos, Trabalho...)"
              className="w-full rounded-input border border-border bg-bg px-2.5 py-2 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
            />
            <div className="flex items-center justify-between gap-1.5">
              <span className="atoll-label text-[11px] text-text-muted">Cor</span>
              <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Cor da ilha">
                {ISLAND_COLOR_TOKENS.map((token) => {
                  const active = newIslandColor === token;
                  return (
                    <button
                      key={token}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={COLOR_LABELS[token]}
                      onClick={() => setNewIslandColor(token)}
                      className={`flex h-5 w-5 items-center justify-center rounded-chip border transition-transform ${
                        active ? 'border-text-primary scale-110' : 'border-border'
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
            </div>
          </div>
        ) : (
          <select
            value={existingIslandId}
            onChange={(e) => setExistingIslandId(e.target.value)}
            aria-label="Escolher ilha existente"
            className="w-full rounded-input border border-border bg-bg px-2.5 py-2 text-xs text-text-primary focus:border-border-focus focus:outline-none"
          >
            {islands.map((island) => (
              <option key={island.id} value={island.id}>
                {island.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Close Tabs (Park) Toggle */}
      <label className="flex cursor-pointer items-center justify-between gap-2 rounded-btn border border-border bg-surface-elevated px-2.5 py-2 text-xs">
        <span className="text-text-primary">Fechar abas após salvar (Estacionar)</span>
        <input
          type="checkbox"
          checked={closeAfterSave}
          onChange={(e) => setCloseAfterSave(e.target.checked)}
          className="h-4 w-4 shrink-0 accent-primary"
        />
      </label>

      {error ? (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      ) : null}

      {/* Actions */}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="atoll-label min-h-[36px] rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus whitespace-nowrap"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={submitting || selectedCount === 0}
          className="atoll-label min-h-[36px] rounded-btn bg-primary px-3.5 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
        >
          {submitting
            ? 'Salvando...'
            : closeAfterSave
              ? `Estacionar (${selectedCount})`
              : `Salvar (${selectedCount})`}
        </button>
      </div>
    </div>
  );
}
