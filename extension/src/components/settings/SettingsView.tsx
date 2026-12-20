import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  Database,
  Download,
  FileDown,
  FileUp,
  Loader2,
  Palette,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { downloadTextFile, readFileAsText } from '../../browser/fileIo';
import { atollDb } from '../../db/atollDb';
import { clearLocalThumbnailCache } from '../../db/thumbnailCache';
import {
  exportBackupJsonV2UseCase,
  exportNetscapeHtmlUseCase,
  importBackupJsonUseCase,
  importNetscapeHtmlUseCase,
  runSmartOrganizerUseCase,
} from '../../db/useCases/maintenance';
import type { ExtensionUpdateCheckResult } from '../../core/releaseUpdater';
import { useTheme } from '../../theme/ThemeProvider';
import type { AtollThemePack } from '../../theme/themeRegistry';
import { SyncSettingsCard } from './SyncSettingsCard';
import { UpdateSettingsCard } from './UpdateSettingsCard';

interface SettingsViewProps {
  deviceId: string;
  onOpenOnboarding: () => void;
  updateRepo: string;
  updateInfo: ExtensionUpdateCheckResult | null;
  checkingUpdate: boolean;
  onCheckUpdateNow: (repoSlug: string) => Promise<void>;
}

interface StatusBanner {
  tone: 'info' | 'error';
  message: string;
}

const ISLAND_PALETTE_PREVIEW: ReadonlyArray<{
  key: keyof AtollThemePack['islandPalette'];
  label: string;
  cssVar: string;
}> = [
  { key: 'blue', label: 'Dev', cssVar: 'var(--atoll-island-blue)' },
  { key: 'purple', label: 'Pesquisa', cssVar: 'var(--atoll-island-purple)' },
  { key: 'green', label: 'Finanças', cssVar: 'var(--atoll-island-green)' },
  { key: 'orange', label: 'Mídia', cssVar: 'var(--atoll-island-orange)' },
  { key: 'cyan', label: 'AI', cssVar: 'var(--atoll-island-cyan)' },
  { key: 'pink', label: 'Design', cssVar: 'var(--atoll-island-pink)' },
];

function getThemeCardTitle(pack: AtollThemePack): string {
  return pack.chrome.terminalChrome ? `${pack.displayName} (TUI)` : pack.displayName;
}

function formatDeviceIdShort(id: string): string {
  if (id.length <= 16) return id;
  return `${id.slice(0, 8)}…${id.slice(-6)}`;
}

export function SettingsView({
  deviceId,
  onOpenOnboarding,
  updateRepo,
  updateInfo,
  checkingUpdate,
  onCheckUpdateNow,
}: SettingsViewProps) {
  const { theme, themeId, setThemeId, themes } = useTheme();

  const [onlyPending, setOnlyPending] = useState<boolean>(true);
  const [organizerRunning, setOrganizerRunning] = useState<boolean>(false);
  const [ioBusy, setIoBusy] = useState<boolean>(false);
  const [copiedDeviceId, setCopiedDeviceId] = useState<boolean>(false);
  const [banner, setBanner] = useState<StatusBanner | null>(null);

  const [clearingPreviews, setClearingPreviews] = useState<boolean>(false);

  const htmlInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const stats = useLiveQuery(
    async () => {
      const [islands, islandTabs, bookmarks, outboxCount, thumbnailsCount] = await Promise.all([
        atollDb.islands.toArray(),
        atollDb.islandTabs.toArray(),
        atollDb.bookmarks.toArray(),
        atollDb.syncOutbox.count(),
        atollDb.tabThumbnails.count(),
      ]);

      const activeIslands = islands.filter((i) => i.deletedAt === null);
      const activeIslandIds = new Set(activeIslands.map((i) => i.id));
      const activeTabs = islandTabs.filter(
        (t) => t.deletedAt === null && activeIslandIds.has(t.islandId),
      );
      const activeBookmarks = bookmarks.filter((b) => b.deletedAt === null);
      const pendingSmartCount = activeBookmarks.filter(
        (b) => !b.aiCategorized || b.tags.length === 0,
      ).length;

      return {
        islandsCount: activeIslands.length,
        tabsCount: activeTabs.length,
        bookmarksCount: activeBookmarks.length,
        pendingSmartCount,
        outboxCount,
        thumbnailsCount,
      };
    },
    [],
    {
      islandsCount: 0,
      tabsCount: 0,
      bookmarksCount: 0,
      pendingSmartCount: 0,
      outboxCount: 0,
      thumbnailsCount: 0,
    },
  );

  const handleClearPreviewCache = async () => {
    if (clearingPreviews || stats.thumbnailsCount === 0) return;
    setClearingPreviews(true);
    setBanner(null);
    try {
      await clearLocalThumbnailCache(atollDb);
      setBanner({
        tone: 'info',
        message: 'Cache local de previews limpo. Nenhum dado sincronizado foi alterado.',
      });
    } catch {
      setBanner({
        tone: 'error',
        message: 'Não foi possível limpar o cache local de previews.',
      });
    } finally {
      setClearingPreviews(false);
    }
  };

  const handleRunSmartOrganizer = async () => {
    if (organizerRunning) return;
    setOrganizerRunning(true);
    setBanner(null);

    try {
      const result = await runSmartOrganizerUseCase(atollDb, { onlyPending });
      if (result.totalActive === 0) {
        setBanner({
          tone: 'info',
          message: 'Nenhum favorito ativo na biblioteca para analisar.',
        });
      } else if (result.analyzedCount === 0) {
        setBanner({
          tone: 'info',
          message: `Todos os ${result.totalActive} links ativos já estão categorizados.`,
        });
      } else {
        setBanner({
          tone: 'info',
          message: `${result.analyzedCount} ${result.analyzedCount === 1 ? 'link analisado' : 'links analisados'}, ${result.updatedCount} ${result.updatedCount === 1 ? 'atualizado' : 'atualizados'}.`,
        });
      }
    } catch (err) {
      setBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? `Erro no Smart Organizer: ${err.message}`
            : 'Não foi possível executar o Smart Organizer.',
      });
    } finally {
      setOrganizerRunning(false);
    }
  };

  const handleImportHtmlFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIoBusy(true);
    setBanner(null);

    try {
      const content = await readFileAsText(file);
      if (content.trim().length === 0) {
        throw new Error('O arquivo HTML selecionado está vazio.');
      }

      const result = await importNetscapeHtmlUseCase(atollDb, content);
      const parts = [
        `${result.addedCount} ${result.addedCount === 1 ? 'adicionado' : 'adicionados'}`,
        `${result.mergedCount} ${result.mergedCount === 1 ? 'mesclado' : 'mesclados'}`,
      ];
      if (result.skippedInvalid > 0) {
        parts.push(
          `${result.skippedInvalid} ${result.skippedInvalid === 1 ? 'ignorado' : 'ignorados'}`,
        );
      }
      setBanner({
        tone: 'info',
        message: `Importação HTML concluída: ${parts.join(', ')}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? `Falha ao importar HTML: ${err.message}`
            : 'Arquivo HTML inválido ou corrompido.',
      });
    } finally {
      setIoBusy(false);
    }
  };

  const handleImportJsonFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setIoBusy(true);
    setBanner(null);

    try {
      const content = await readFileAsText(file);
      if (content.trim().length === 0) {
        throw new Error('O arquivo JSON selecionado está vazio.');
      }

      const result = await importBackupJsonUseCase(atollDb, content);
      const migrationNote =
        result.sourceVersion === 1
          ? 'Migração automática NullVault v1 → Atoll v2 concluída: '
          : 'Backup JSON v2 restaurado: ';

      const details = [
        `${result.bookmarksAdded} favoritos novos`,
        `${result.bookmarksMerged} mesclados`,
      ];
      if (result.sourceVersion === 2) {
        details.push(`${result.islandsImported} ilhas`, `${result.tabsImported} abas`);
      }

      setBanner({
        tone: 'info',
        message: `${migrationNote}${details.join(', ')}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? `Falha ao restaurar JSON: ${err.message}`
            : 'Formato de backup JSON inválido ou corrompido.',
      });
    } finally {
      setIoBusy(false);
    }
  };

  const handleExportHtml = async () => {
    if (ioBusy) return;
    setIoBusy(true);
    setBanner(null);

    try {
      const result = await exportNetscapeHtmlUseCase(atollDb);
      downloadTextFile(result.filename, result.content, result.mimeType);
      setBanner({
        tone: 'info',
        message: `Exportados ${result.count} ${result.count === 1 ? 'favorito' : 'favoritos'} para ${result.filename}.`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? `Falha ao exportar HTML: ${err.message}`
            : 'Não foi possível exportar os favoritos em HTML.',
      });
    } finally {
      setIoBusy(false);
    }
  };

  const handleExportJsonV2 = async () => {
    if (ioBusy) return;
    setIoBusy(true);
    setBanner(null);

    try {
      const result = await exportBackupJsonV2UseCase(atollDb);
      downloadTextFile(result.filename, result.content, result.mimeType);
      setBanner({
        tone: 'info',
        message: `Backup v2 salvo (${result.counts.islands} ilhas, ${result.counts.islandTabs} abas, ${result.counts.bookmarks} favoritos).`,
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        message:
          err instanceof Error
            ? `Falha ao exportar backup JSON v2: ${err.message}`
            : 'Não foi possível gerar o backup JSON v2.',
      });
    } finally {
      setIoBusy(false);
    }
  };

  const handleCopyDeviceId = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(deviceId);
        setCopiedDeviceId(true);
        window.setTimeout(() => setCopiedDeviceId(false), 1800);
      }
    } catch {
      setBanner({
        tone: 'error',
        message: 'Não foi possível copiar o identificador do dispositivo.',
      });
    }
  };

  const prefix = theme.chrome.terminalChrome ? theme.chrome.commandPrefix : '';

  return (
    <section className="flex flex-col gap-list-gap">
      {/* Status / Error Banner */}
      {banner ? (
        <div
          role={banner.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-start justify-between gap-2 rounded-btn border px-2.5 py-2 text-xs ${
            banner.tone === 'error'
              ? 'border-error bg-surface text-error'
              : 'border-border-focus bg-surface-elevated text-text-primary'
          }`}
        >
          <span className="flex min-w-0 flex-1 items-start gap-1.5">
            {banner.tone === 'error' ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : null}
            <span className="min-w-0 flex-1">
              {theme.chrome.terminalChrome ? theme.chrome.statusPrefix : ''}
              {banner.message}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            aria-label="Dispensar mensagem"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-btn text-text-muted hover:text-text-primary"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Card 1: Appearance & Themes */}
      <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="atoll-heading atoll-label text-xs text-text-primary">
              {prefix}Aparência &amp; Temas
            </h2>
          </div>
          <span className="atoll-label text-[11px] text-text-muted">
            {theme.density.preset}
          </span>
        </div>

        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Temas do Atoll">
          {themes.map((pack) => {
            const isSelected = pack.id === themeId;
            return (
              <button
                key={pack.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                onClick={() => setThemeId(pack.id)}
                className={`atoll-item flex w-full items-center justify-between gap-3 rounded-btn border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${
                  isSelected
                    ? 'border-border-focus bg-surface-elevated'
                    : 'border-border bg-bg hover:border-border-focus'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5">
                    <span className="atoll-heading truncate text-xs text-text-primary">
                      {getThemeCardTitle(pack)}
                    </span>
                    {isSelected ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    ) : null}
                  </div>
                  <p className="text-[11px] text-text-muted">
                    {pack.mode === 'light' ? 'Claro' : 'Escuro'} · {pack.typography.family} ·{' '}
                    {pack.surface.style}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1" aria-hidden="true">
                  <span
                    className="h-3.5 w-3.5 rounded-chip border border-border"
                    style={{ backgroundColor: pack.colors.background }}
                  />
                  <span
                    className="h-3.5 w-3.5 rounded-chip border border-border"
                    style={{ backgroundColor: pack.colors.surface }}
                  />
                  <span
                    className="h-3.5 w-3.5 rounded-chip border border-border"
                    style={{ backgroundColor: pack.colors.primary }}
                  />
                  <span
                    className="h-3.5 w-3.5 rounded-chip border border-border"
                    style={{ backgroundColor: pack.colors.secondary }}
                  />
                </div>
              </button>
            );
          })}
        </div>

        {/* Compact Live Preview */}
        <div className="flex flex-col gap-2 rounded-btn border border-border bg-bg p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="atoll-label text-[11px] text-text-muted">
              {theme.chrome.terminalChrome ? theme.chrome.statusPrefix : ''}
              Pré-visualização ao vivo
            </span>
            <span className="text-[11px] tabular-nums text-text-muted">
              {theme.typography.baseSizePx}px · r={theme.shape.cardRadiusDp}
            </span>
          </div>

          <div className="flex items-center gap-2 rounded-input border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-text-muted">
            <Search className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">{theme.chrome.searchPlaceholder}</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {ISLAND_PALETTE_PREVIEW.map((chip) => (
              <span
                key={chip.key}
                className="atoll-label inline-flex items-center gap-1.5 rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-text-primary"
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-chip"
                  style={{ backgroundColor: chip.cssVar }}
                />
                {chip.label}
              </span>
            ))}
          </div>
        </div>
      </article>

      {/* Card 2: BYOB Sync & E2EE */}
      <SyncSettingsCard />

      {/* Card 3: Smart Organizer (100% Offline) */}
      <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="atoll-heading atoll-label text-xs text-text-primary">
              {prefix}Smart Organizer (100% Offline)
            </h2>
          </div>
          <span className="atoll-label rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] tabular-nums text-text-muted whitespace-nowrap">
            {stats.pendingSmartCount}{' '}
            {stats.pendingSmartCount === 1 ? 'pendente' : 'pendentes'}
          </span>
        </div>

        <p className="text-xs text-text-muted">
          Classifica domínios, sugere pastas e gera Smart Tags localmente sem enviar nenhum link
          para a nuvem. Pastas personalizadas são sempre preservadas.
        </p>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-text-primary">
          <input
            type="checkbox"
            checked={onlyPending}
            onChange={(e) => setOnlyPending(e.target.checked)}
            className="h-4 w-4 shrink-0 accent-primary"
          />
          <span>Processar apenas links novos ou sem tags</span>
        </label>

        <button
          type="button"
          disabled={organizerRunning}
          onClick={() => void handleRunSmartOrganizer()}
          className="atoll-label inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-btn bg-primary px-3 py-2 text-xs text-on-primary transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
        >
          {organizerRunning ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          {organizerRunning
            ? 'Analisando biblioteca...'
            : theme.chrome.terminalChrome
              ? '$ execute --smart-organizer'
              : 'Executar Smart Organizer'}
        </button>
      </article>

      {/* Card 3: Backup, Migration & Portability */}
      <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="atoll-heading atoll-label text-xs text-text-primary">
              {prefix}Backup, Migração &amp; Portabilidade
            </h2>
          </div>
          <span className="atoll-label text-[11px] text-text-muted">v2</span>
        </div>

        <p className="text-xs text-text-muted">
          Importe favoritos de qualquer navegador sem duplicatas ou faça backup completo de Ilhas,
          Abas e Biblioteca em JSON padrão Atoll v2.
        </p>

        <input
          ref={htmlInputRef}
          type="file"
          hidden
          accept=".html,.htm,text/html"
          onChange={(e) => void handleImportHtmlFile(e)}
        />
        <input
          ref={jsonInputRef}
          type="file"
          hidden
          accept=".json,application/json"
          onChange={(e) => void handleImportJsonFile(e)}
        />

        <div className="flex flex-col gap-2">
          <button
            type="button"
            disabled={ioBusy}
            onClick={() => htmlInputRef.current?.click()}
            className="atoll-label inline-flex min-h-[36px] w-full items-center justify-start gap-2 rounded-btn border border-border bg-surface-elevated px-3 py-2 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            <FileUp className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">Importar Favoritos (HTML Netscape)</span>
          </button>

          <button
            type="button"
            disabled={ioBusy}
            onClick={() => jsonInputRef.current?.click()}
            className="atoll-label inline-flex min-h-[36px] w-full items-center justify-start gap-2 rounded-btn border border-border bg-surface-elevated px-3 py-2 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            <Upload className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">Restaurar Backup (JSON v2 / NullVault v1)</span>
          </button>

          <button
            type="button"
            disabled={ioBusy}
            onClick={() => void handleExportHtml()}
            className="atoll-label inline-flex min-h-[36px] w-full items-center justify-start gap-2 rounded-btn border border-border bg-bg px-3 py-2 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            <FileDown className="h-3.5 w-3.5 shrink-0 text-secondary" aria-hidden="true" />
            <span className="truncate">Exportar Favoritos (HTML Netscape)</span>
          </button>

          <button
            type="button"
            disabled={ioBusy}
            onClick={() => void handleExportJsonV2()}
            className="atoll-label inline-flex min-h-[36px] w-full items-center justify-start gap-2 rounded-btn border border-border bg-bg px-3 py-2 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            <Download className="h-3.5 w-3.5 shrink-0 text-secondary" aria-hidden="true" />
            <span className="truncate">Exportar Backup Completo (JSON v2)</span>
          </button>
        </div>
      </article>

      {/* Card 4: Updates (GitHub Releases) */}
      <UpdateSettingsCard
        repoSlug={updateRepo}
        updateInfo={updateInfo}
        checking={checkingUpdate}
        onCheckNow={onCheckUpdateNow}
      />

      {/* Card 5: System, Telemetry & Guide */}
      <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
        <div className="flex items-center justify-between gap-2">
          <h2 className="atoll-heading atoll-label text-xs text-text-primary">
            {prefix}Sistema, Telemetria &amp; Guia
          </h2>
          <span className="atoll-label text-[11px] text-text-muted">Offline</span>
        </div>

        {/* Live Counts Grid */}
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-btn border border-border bg-bg px-2.5 py-2">
            <div className="atoll-label text-[11px] text-text-muted">Ilhas</div>
            <div className="atoll-heading text-base tabular-nums text-text-primary">
              {stats.islandsCount}
            </div>
          </div>
          <div className="rounded-btn border border-border bg-bg px-2.5 py-2">
            <div className="atoll-label text-[11px] text-text-muted">Abas em Ilhas</div>
            <div className="atoll-heading text-base tabular-nums text-text-primary">
              {stats.tabsCount}
            </div>
          </div>
          <div className="rounded-btn border border-border bg-bg px-2.5 py-2">
            <div className="atoll-label text-[11px] text-text-muted">Favoritos</div>
            <div className="atoll-heading text-base tabular-nums text-text-primary">
              {stats.bookmarksCount}
            </div>
          </div>
          <div className="rounded-btn border border-border bg-bg px-2.5 py-2">
            <div className="atoll-label text-[11px] text-text-muted">Fila de Sync</div>
            <div className="atoll-heading text-base tabular-nums text-text-primary">
              {stats.outboxCount}
            </div>
          </div>
        </div>

        {/* Local Device ID */}
        <div className="flex items-center justify-between gap-2 rounded-btn border border-border bg-surface-elevated px-2.5 py-2">
          <div className="min-w-0 flex-1">
            <div className="atoll-label text-[11px] text-text-muted">ID do dispositivo</div>
            <div className="truncate text-xs tabular-nums text-text-primary" title={deviceId}>
              {formatDeviceIdShort(deviceId)}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyDeviceId()}
            aria-label="Copiar ID do dispositivo"
            className="atoll-label inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-btn border border-border bg-surface px-2 py-1 text-[11px] text-text-primary transition-colors hover:border-border-focus"
          >
            {copiedDeviceId ? (
              <>
                <Check className="h-3 w-3 text-primary" aria-hidden="true" />
                Copiado
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-text-muted" aria-hidden="true" />
                Copiar
              </>
            )}
          </button>
        </div>

        <button
          type="button"
          disabled={clearingPreviews || stats.thumbnailsCount === 0}
          onClick={() => void handleClearPreviewCache()}
          className="atoll-label inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-btn border border-border bg-bg px-3 py-1.5 text-xs text-text-muted transition-colors hover:border-border-focus hover:text-text-primary disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
        >
          <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Limpar cache local de previews ({stats.thumbnailsCount}{' '}
          {stats.thumbnailsCount === 1 ? 'imagem' : 'imagens'})
        </button>

        <button
          type="button"
          onClick={onOpenOnboarding}
          className="atoll-label inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-3 py-2 text-xs text-text-primary transition-colors hover:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          Abrir Guia de Boas-Vindas
        </button>
      </article>
    </section>
  );
}
