import { Check, ChevronDown, ChevronRight, Globe, Layers, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getExtensionBrowserApi,
  webExtensionTabsAdapter,
  type BrowserTabsAdapter,
  type OpenBrowserTab,
} from '../../browser/tabsAdapter';
import {
  partitionTabsByBrowserGroup,
  type CapturedTabBucket,
} from '../../core/browserGroupCapture';
import type { ColorToken, Island } from '../../core/types';
import { normalizeUrl } from '../../core/urlNormalizer';
import { atollDb } from '../../db/atollDb';
import { captureActiveTabThumbnailInBackground } from '../../db/thumbnailCache';
import {
  captureAndParkTabsUseCase,
  captureGroupedTabsUseCase,
} from '../../db/useCases/islands';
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

interface BucketDraft {
  name: string;
  colorToken: ColorToken;
}

type CaptureMode = 'separate' | 'merge';

interface CaptureTabsModalProps {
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

export function CaptureTabsModal({
  islands,
  deviceId,
  adapter = webExtensionTabsAdapter,
  onClose,
  onCaptured,
}: CaptureTabsModalProps) {
  const { theme } = useTheme();
  const [openTabs, setOpenTabs] = useState<OpenBrowserTab[]>([]);
  const [buckets, setBuckets] = useState<CapturedTabBucket[]>([]);
  const [bucketDrafts, setBucketDrafts] = useState<Record<string, BucketDraft>>({});
  const [selectedTabIds, setSelectedTabIds] = useState<Set<number>>(new Set());
  const [expandedBucketKeys, setExpandedBucketKeys] = useState<Set<string>>(new Set());
  const [openColorPickerKey, setOpenColorPickerKey] = useState<string | null>(null);

  const [captureMode, setCaptureMode] = useState<CaptureMode>('separate');
  const [destinationMode, setDestinationMode] = useState<'new' | 'existing'>('new');
  const [mergedIslandName, setMergedIslandName] = useState<string>('');
  const [mergedIslandColor, setMergedIslandColor] = useState<ColorToken>('blue');
  const [existingIslandId, setExistingIslandId] = useState<string>(islands[0]?.id ?? '');
  const [closeAfterSave, setCloseAfterSave] = useState<boolean>(true);

  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const loadWindowState = useCallback(
    async (preserveSelection: boolean) => {
      try {
        const [tabs, groups] = await Promise.all([
          adapter.getCurrentWindowTabs(),
          adapter.getCurrentWindowTabGroups(),
        ]);

        const nextBuckets = partitionTabsByBrowserGroup(tabs, groups);
        const nativeGroupCount = nextBuckets.filter((b) => !b.isUngrouped).length;

        setOpenTabs(tabs);
        setBuckets(nextBuckets);

        setBucketDrafts((prev) => {
          const next: Record<string, BucketDraft> = {};
          for (const bucket of nextBuckets) {
            if (preserveSelection && prev[bucket.key]) {
              next[bucket.key] = prev[bucket.key];
            } else {
              next[bucket.key] = {
                name: bucket.suggestedName,
                colorToken: bucket.suggestedColorToken,
              };
            }
          }
          return next;
        });

        setSelectedTabIds((prev) => {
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

        if (!preserveSelection) {
          if (nativeGroupCount >= 1) {
            setCaptureMode('separate');
            setExpandedBucketKeys(new Set());
          } else {
            setCaptureMode('merge');
            setExpandedBucketKeys(new Set(nextBuckets.map((b) => b.key)));
          }
        }
      } catch {
        setOpenTabs([]);
        setBuckets([]);
      } finally {
        setLoading(false);
      }
    },
    [adapter],
  );

  useEffect(() => {
    void loadWindowState(false);

    const api = getExtensionBrowserApi();
    const tabsEvents = api?.tabs;
    const groupEvents = api?.tabGroups;

    const handleChange = () => {
      void loadWindowState(true);
    };

    tabsEvents?.onCreated?.addListener?.(handleChange);
    tabsEvents?.onRemoved?.addListener?.(handleChange);
    tabsEvents?.onUpdated?.addListener?.(handleChange);
    groupEvents?.onCreated?.addListener?.(handleChange);
    groupEvents?.onRemoved?.addListener?.(handleChange);
    groupEvents?.onUpdated?.addListener?.(handleChange);

    return () => {
      tabsEvents?.onCreated?.removeListener?.(handleChange);
      tabsEvents?.onRemoved?.removeListener?.(handleChange);
      tabsEvents?.onUpdated?.removeListener?.(handleChange);
      groupEvents?.onCreated?.removeListener?.(handleChange);
      groupEvents?.onRemoved?.removeListener?.(handleChange);
      groupEvents?.onUpdated?.removeListener?.(handleChange);
    };
  }, [loadWindowState]);

  useEffect(() => {
    if (islands.length === 0 && destinationMode === 'existing') {
      setDestinationMode('new');
    } else if (!existingIslandId && islands[0]) {
      setExistingIslandId(islands[0].id);
    }
  }, [islands, destinationMode, existingIslandId]);

  const nativeBuckets = useMemo(
    () => buckets.filter((b) => !b.isUngrouped),
    [buckets],
  );
  const ungroupedBucket = useMemo(
    () => buckets.find((b) => b.isUngrouped) ?? null,
    [buckets],
  );

  const selectedTabs = useMemo(
    () => openTabs.filter((t) => selectedTabIds.has(t.tabId)),
    [openTabs, selectedTabIds],
  );

  const selectedBucketsCount = useMemo(
    () =>
      buckets.filter((b) => b.tabs.some((t) => selectedTabIds.has(t.tabId))).length,
    [buckets, selectedTabIds],
  );

  const toggleBucketSelection = (bucket: CapturedTabBucket) => {
    setSelectedTabIds((prev) => {
      const next = new Set(prev);
      const anySelected = bucket.tabs.some((t) => prev.has(t.tabId));
      if (anySelected) {
        for (const tab of bucket.tabs) {
          next.delete(tab.tabId);
        }
      } else {
        for (const tab of bucket.tabs) {
          next.add(tab.tabId);
        }
      }
      return next;
    });
  };

  const toggleTabSelection = (tabId: number) => {
    setSelectedTabIds((prev) => {
      const next = new Set(prev);
      if (next.has(tabId)) {
        next.delete(tabId);
      } else {
        next.add(tabId);
      }
      return next;
    });
  };

  const toggleExpandBucket = (key: string) => {
    setExpandedBucketKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const updateBucketDraft = (key: string, patch: Partial<BucketDraft>) => {
    setBucketDrafts((prev) => {
      const current = prev[key] ?? { name: '', colorToken: 'blue' as ColorToken };
      return {
        ...prev,
        [key]: { ...current, ...patch },
      };
    });
  };

  const selectAllTabs = () => {
    setSelectedTabIds(new Set(openTabs.map((t) => t.tabId)));
  };

  const clearAllTabs = () => {
    setSelectedTabIds(new Set());
  };

  const selectOnlyActive = () => {
    const active = openTabs.find((t) => t.active);
    setSelectedTabIds(active ? new Set([active.tabId]) : new Set());
  };

  const handleConfirm = async () => {
    setError(null);

    if (selectedTabs.length === 0) {
      setError('Selecione ao menos uma aba web para capturar.');
      return;
    }

    const triggerActiveTabThumbnailCapture = async () => {
      const activeCapturedTab = selectedTabs.find((tab) => tab.active);
      if (!activeCapturedTab) return;
      try {
        const canonical = normalizeUrl(activeCapturedTab.url).canonicalUrl;
        await captureActiveTabThumbnailInBackground(atollDb, canonical, adapter);
      } catch {
        // Never stall or fail tab capture if thumbnail capture fails
      }
    };

    if (captureMode === 'separate') {
      const preparedBuckets: Array<{
        name: string;
        colorToken: ColorToken;
        tabs: OpenBrowserTab[];
      }> = [];

      for (const bucket of buckets) {
        const chosenTabs = bucket.tabs.filter((t) => selectedTabIds.has(t.tabId));
        if (chosenTabs.length === 0) {
          continue;
        }
        const draft = bucketDrafts[bucket.key];
        const trimmedName = (draft?.name ?? bucket.suggestedName).trim();
        if (trimmedName.length === 0) {
          setError(`Informe um nome para "${bucket.suggestedName}".`);
          return;
        }
        preparedBuckets.push({
          name: trimmedName,
          colorToken: draft?.colorToken ?? bucket.suggestedColorToken,
          tabs: chosenTabs,
        });
      }

      if (preparedBuckets.length === 0) {
        setError('Selecione ao menos um grupo ou aba para capturar.');
        return;
      }

      setSubmitting(true);
      try {
        await triggerActiveTabThumbnailCapture();
        const result = await captureGroupedTabsUseCase(atollDb, adapter, {
          buckets: preparedBuckets,
          closeAfterSave,
          sourceDevice: deviceId,
        });

        const islandCount = result.islands.length;
        const tabCount = result.savedCount + result.updatedCount;
        const islandLabel = islandCount === 1 ? 'ilha capturada' : 'ilhas capturadas';
        const tabLabel = tabCount === 1 ? 'aba' : 'abas';
        onCaptured(`${islandCount} ${islandLabel} (${tabCount} ${tabLabel})`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Erro ao capturar ilhas.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Merge mode: combine all selected tabs into 1 new or existing island
    if (destinationMode === 'new' && mergedIslandName.trim().length === 0) {
      setError('Informe um nome para a nova ilha.');
      return;
    }
    if (destinationMode === 'existing' && !existingIslandId) {
      setError('Selecione uma ilha de destino.');
      return;
    }

    setSubmitting(true);
    try {
      await triggerActiveTabThumbnailCapture();
      const result = await captureAndParkTabsUseCase(atollDb, adapter, {
        ...(destinationMode === 'new'
          ? {
              newIsland: {
                name: mergedIslandName.trim(),
                colorToken: mergedIslandColor,
              },
            }
          : { islandId: existingIslandId }),
        tabs: selectedTabs,
        closeAfterSave,
        sourceDevice: deviceId,
      });

      const totalProcessed = result.savedCount + result.updatedCount;
      const tabLabel = totalProcessed === 1 ? 'aba' : 'abas';
      if (destinationMode === 'new') {
        onCaptured(`1 ilha capturada (${totalProcessed} ${tabLabel})`);
      } else {
        const verb = closeAfterSave
          ? totalProcessed === 1
            ? 'estacionada'
            : 'estacionadas'
          : totalProcessed === 1
            ? 'salva'
            : 'salvas';
        onCaptured(`${totalProcessed} ${tabLabel} ${verb} em "${result.island.name}"`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao capturar abas.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderBucketRow = (bucket: CapturedTabBucket) => {
    const draft = bucketDrafts[bucket.key] ?? {
      name: bucket.suggestedName,
      colorToken: bucket.suggestedColorToken,
    };
    const bucketSelectedCount = bucket.tabs.filter((t) => selectedTabIds.has(t.tabId)).length;
    const isChecked = bucketSelectedCount > 0;
    const isPartial = bucketSelectedCount > 0 && bucketSelectedCount < bucket.tabs.length;
    const isExpanded = expandedBucketKeys.has(bucket.key);
    const isColorPickerOpen = openColorPickerKey === bucket.key;

    return (
      <div
        key={bucket.key}
        className={`flex flex-col rounded-btn border transition-colors ${
          isChecked
            ? 'border-border-focus bg-surface'
            : 'border-border bg-surface-elevated opacity-75'
        }`}
      >
        <div className="flex items-center gap-1.5 px-2 py-1.5">
          <input
            type="checkbox"
            checked={isChecked}
            ref={(el) => {
              if (el) {
                el.indeterminate = isPartial;
              }
            }}
            onChange={() => toggleBucketSelection(bucket)}
            aria-label={`Selecionar ${draft.name || bucket.suggestedName}`}
            className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-primary"
          />

          {/* Color Dot (clickable in separate mode to pick color) */}
          <button
            type="button"
            onClick={() =>
              setOpenColorPickerKey((prev) => (prev === bucket.key ? null : bucket.key))
            }
            disabled={captureMode !== 'separate'}
            title={
              captureMode === 'separate'
                ? `Cor: ${COLOR_LABELS[draft.colorToken]} (clique para alterar)`
                : COLOR_LABELS[draft.colorToken]
            }
            aria-label={`Cor da ilha ${draft.name || bucket.suggestedName}`}
            className="h-3.5 w-3.5 shrink-0 rounded-chip border border-border transition-transform hover:scale-110 disabled:cursor-default disabled:hover:scale-100"
            style={{ backgroundColor: `var(--atoll-island-${draft.colorToken})` }}
          />

          {/* Editable name in separate mode, label in merge mode */}
          {captureMode === 'separate' ? (
            <input
              type="text"
              maxLength={80}
              value={draft.name}
              onChange={(e) => updateBucketDraft(bucket.key, { name: e.target.value })}
              aria-label={`Nome da ilha para ${bucket.suggestedName}`}
              placeholder={bucket.suggestedName}
              className="min-w-0 flex-1 rounded-input border border-border bg-bg px-2 py-1 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
            />
          ) : (
            <span className="min-w-0 flex-1 truncate text-xs text-text-primary">
              {draft.name || bucket.suggestedName}
            </span>
          )}

          {!bucket.isUngrouped && !bucket.hasExplicitTitle ? (
            <span
              title="Nome sugerido automaticamente pelo domínio predominante"
              className="atoll-label shrink-0 rounded-chip border border-border bg-surface-elevated px-1.5 py-0.5 text-[10px] text-text-muted"
            >
              auto
            </span>
          ) : null}

          <span className="shrink-0 text-[11px] tabular-nums text-text-muted whitespace-nowrap">
            {isPartial
              ? `${bucketSelectedCount}/${bucket.tabs.length}`
              : `${bucket.tabs.length}`}{' '}
            {bucket.tabs.length === 1 ? 'aba' : 'abas'}
          </span>

          <button
            type="button"
            onClick={() => toggleExpandBucket(bucket.key)}
            aria-expanded={isExpanded}
            aria-label={
              isExpanded
                ? `Recolher abas de ${draft.name || bucket.suggestedName}`
                : `Ver abas de ${draft.name || bucket.suggestedName}`
            }
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-btn text-text-muted transition-colors hover:bg-surface-elevated hover:text-text-primary"
          >
            {isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Inline Color Picker Row */}
        {captureMode === 'separate' && isColorPickerOpen ? (
          <div className="flex items-center justify-between gap-2 border-t border-border bg-surface-elevated px-2.5 py-1.5">
            <span className="atoll-label text-[10px] text-text-muted">Cor da ilha</span>
            <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Escolher cor">
              {ISLAND_COLOR_TOKENS.map((token) => {
                const active = draft.colorToken === token;
                return (
                  <button
                    key={token}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={COLOR_LABELS[token]}
                    onClick={() => {
                      updateBucketDraft(bucket.key, { colorToken: token });
                      setOpenColorPickerKey(null);
                    }}
                    className={`flex h-4 w-4 items-center justify-center rounded-chip border transition-transform ${
                      active ? 'border-text-primary scale-110' : 'border-border'
                    }`}
                    style={{ backgroundColor: `var(--atoll-island-${token})` }}
                  >
                    {active ? (
                      <Check className="h-2.5 w-2.5 text-on-primary" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Collapsible Tab URL Preview */}
        {isExpanded ? (
          <ul className="flex flex-col gap-0.5 border-t border-border bg-bg p-1.5">
            {bucket.tabs.map((tab) => {
              const tabChecked = selectedTabIds.has(tab.tabId);
              return (
                <li key={tab.tabId}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-btn px-1.5 py-1 text-xs transition-colors hover:bg-surface-elevated">
                    <input
                      type="checkbox"
                      checked={tabChecked}
                      onChange={() => toggleTabSelection(tab.tabId)}
                      className="h-3.5 w-3.5 shrink-0 accent-primary"
                    />
                    <TabFavicon url={tab.faviconUrl} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-text-primary">{tab.title || tab.url}</p>
                      <p className="truncate text-[11px] text-text-muted">{tab.url}</p>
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
        ) : null}
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Capturar abas e ilhas do navegador"
      className="atoll-card flex flex-col gap-list-gap rounded-card border border-border-focus bg-surface p-card"
    >
      {/* Modal Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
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

      {/* Mode Switcher: Keep Separated vs Merge into 1 Island */}
      {!loading && openTabs.length > 0 ? (
        <div className="grid grid-cols-2 gap-1.5 rounded-btn bg-surface-elevated p-1">
          <button
            type="button"
            onClick={() => setCaptureMode('separate')}
            className={`atoll-label rounded-btn px-2 py-1.5 text-[11px] leading-tight transition-colors ${
              captureMode === 'separate'
                ? 'border border-border-focus bg-surface text-primary'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            Manter separadas
            <span className="block text-[10px] font-normal text-text-muted">
              1 ilha por grupo
            </span>
          </button>
          <button
            type="button"
            onClick={() => setCaptureMode('merge')}
            className={`atoll-label rounded-btn px-2 py-1.5 text-[11px] leading-tight transition-colors ${
              captureMode === 'merge'
                ? 'border border-border-focus bg-surface text-primary'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            Juntar em 1 ilha
            <span className="block text-[10px] font-normal text-text-muted">
              Unir selecionadas
            </span>
          </button>
        </div>
      ) : null}

      {/* Quick Selection Controls */}
      {!loading && openTabs.length > 0 ? (
        <div className="flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={selectAllTabs}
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
            {selectedTabs.length > 0 ? (
              <button
                type="button"
                onClick={clearAllTabs}
                className="atoll-label rounded-btn border border-border bg-surface-elevated px-2 py-1 text-xs text-text-muted transition-colors hover:border-border-focus hover:text-text-primary whitespace-nowrap"
              >
                Limpar
              </button>
            ) : null}
          </div>
          <span className="text-xs tabular-nums text-text-muted whitespace-nowrap">
            {selectedTabs.length} selecionada{selectedTabs.length === 1 ? '' : 's'}
          </span>
        </div>
      ) : null}

      {/* Buckets List: Detected Browser Islands + Loose Tabs */}
      <div className="max-h-64 overflow-y-auto rounded-input border border-border bg-bg p-1.5">
        {loading ? (
          <p className="p-2 text-xs text-text-muted">
            Detectando abas e grupos da janela atual...
          </p>
        ) : openTabs.length === 0 ? (
          <p className="p-2 text-xs text-text-muted">
            Nenhuma aba web (http/https) aberta nesta janela.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {nativeBuckets.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <span className="atoll-label px-1 text-[10px] uppercase tracking-wider text-text-muted">
                  Ilhas do navegador ({nativeBuckets.length})
                </span>
                {nativeBuckets.map((bucket) => renderBucketRow(bucket))}
              </div>
            ) : null}

            {ungroupedBucket ? (
              <div className="flex flex-col gap-1.5">
                {nativeBuckets.length > 0 ? (
                  <span className="atoll-label px-1 text-[10px] uppercase tracking-wider text-text-muted">
                    Abas soltas
                  </span>
                ) : null}
                {renderBucketRow(ungroupedBucket)}
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Destination Selector (shown only in Merge mode) */}
      {!loading && openTabs.length > 0 && captureMode === 'merge' ? (
        <div className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-1.5 rounded-btn bg-surface-elevated p-1">
            <button
              type="button"
              onClick={() => setDestinationMode('new')}
              className={`atoll-label rounded-btn px-2 py-1.5 text-xs transition-colors whitespace-nowrap ${
                destinationMode === 'new'
                  ? 'border border-border-focus bg-surface text-primary'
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
                  ? 'border border-border-focus bg-surface text-primary'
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
                value={mergedIslandName}
                onChange={(e) => setMergedIslandName(e.target.value)}
                placeholder="Nome da ilha (ex: Estudos, Trabalho...)"
                className="w-full rounded-input border border-border bg-bg px-2.5 py-2 text-xs text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none"
              />
              <div className="flex items-center justify-between gap-1.5">
                <span className="atoll-label text-[11px] text-text-muted">Cor</span>
                <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Cor da ilha">
                  {ISLAND_COLOR_TOKENS.map((token) => {
                    const active = mergedIslandColor === token;
                    return (
                      <button
                        key={token}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={COLOR_LABELS[token]}
                        onClick={() => setMergedIslandColor(token)}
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
      ) : null}

      {/* Close Captured Tabs Toggle */}
      {!loading && openTabs.length > 0 ? (
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-btn border border-border bg-surface-elevated px-2.5 py-2 text-xs">
          <span className="text-text-primary">Fechar abas capturadas no navegador</span>
          <input
            type="checkbox"
            checked={closeAfterSave}
            onChange={(e) => setCloseAfterSave(e.target.checked)}
            className="h-4 w-4 shrink-0 accent-primary"
          />
        </label>
      ) : null}

      {error ? (
        <p role="alert" className="text-xs text-error">
          {error}
        </p>
      ) : null}

      {/* Footer Actions */}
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
          disabled={submitting || selectedTabs.length === 0}
          className="atoll-label min-h-[36px] rounded-btn bg-primary px-3.5 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
        >
          {submitting
            ? 'Capturando...'
            : captureMode === 'separate'
              ? `Capturar ${selectedBucketsCount} ${selectedBucketsCount === 1 ? 'ilha' : 'ilhas'} (${selectedTabs.length})`
              : closeAfterSave
                ? `Estacionar (${selectedTabs.length})`
                : `Salvar (${selectedTabs.length})`}
        </button>
      </div>
    </div>
  );
}
