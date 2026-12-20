import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import {
  canReloadExtension,
  detectBrowserTarget,
  detectInstalledExtensionVersion,
  normalizeGithubRepoSlug,
  reloadExtensionSafely,
  type ExtensionUpdateCheckResult,
} from '../../core/releaseUpdater';
import { useTheme } from '../../theme/ThemeProvider';

export interface UpdateSettingsCardProps {
  repoSlug: string;
  updateInfo: ExtensionUpdateCheckResult | null;
  checking: boolean;
  onCheckNow: (repoSlug: string) => Promise<void>;
}

function formatCheckTime(timestamp?: number): string {
  if (!timestamp) return 'Ainda não verificado';
  try {
    return new Date(timestamp).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Verificado';
  }
}

export function UpdateSettingsCard({
  repoSlug,
  updateInfo,
  checking,
  onCheckNow,
}: UpdateSettingsCardProps) {
  const { theme } = useTheme();
  const [draftRepo, setDraftRepo] = useState<string>(repoSlug);

  useEffect(() => {
    setDraftRepo(repoSlug);
  }, [repoSlug]);

  const currentVersion = detectInstalledExtensionVersion();
  const browserTarget = detectBrowserTarget();
  const reloadSupported = canReloadExtension();
  const prefix = theme.chrome.terminalChrome ? theme.chrome.commandPrefix : '';
  const statusPrefix = theme.chrome.terminalChrome ? theme.chrome.statusPrefix : '';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeGithubRepoSlug(draftRepo);
    setDraftRepo(cleaned);
    await onCheckNow(cleaned);
  };

  return (
    <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Download className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h2 className="atoll-heading atoll-label truncate text-xs text-text-primary">
            {prefix}Atualizações (GitHub Releases)
          </h2>
        </div>
        <span className="atoll-label shrink-0 rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] tabular-nums text-text-muted whitespace-nowrap">
          v{currentVersion} · {browserTarget === 'firefox' ? 'Firefox' : 'Chromium'}
        </span>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="atoll-update-repo"
            className="atoll-label text-[11px] text-text-muted"
          >
            Repositório GitHub (usuario/repo)
          </label>
          <input
            id="atoll-update-repo"
            type="text"
            placeholder="SEU_USUARIO/atoll-extension"
            value={draftRepo}
            onChange={(e) => setDraftRepo(e.target.value)}
            className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="submit"
            disabled={checking}
            className="atoll-label inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-btn bg-primary px-2.5 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            {checking ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {checking ? 'Verificando...' : 'Verificar agora'}
          </button>

          <button
            type="button"
            disabled={!reloadSupported}
            onClick={() => reloadExtensionSafely()}
            title={
              reloadSupported
                ? 'Recarregar a extensão instalada após extrair o .zip'
                : 'Disponível apenas na extensão instalada'
            }
            className="atoll-label inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            <RotateCw className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            Recarregar extensão
          </button>
        </div>
      </form>

      {/* Update Result Status & Release Notes */}
      {updateInfo ? (
        <div
          role={updateInfo.status === 'error' ? 'alert' : 'status'}
          className={`flex flex-col gap-2 rounded-btn border px-2.5 py-2 text-xs ${
            updateInfo.status === 'error'
              ? 'border-error bg-bg text-error'
              : updateInfo.status === 'update-available'
                ? 'border-border-focus bg-surface-elevated text-text-primary'
                : 'border-border bg-bg text-text-primary'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 items-center gap-1.5 font-medium">
              {updateInfo.status === 'error' ? (
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
              )}
              <span className="truncate">
                {statusPrefix}
                {updateInfo.status === 'update-available' && updateInfo.latestVersion
                  ? `Nova versão v${updateInfo.latestVersion} disponível`
                  : updateInfo.status === 'up-to-date'
                    ? `Você já está na versão mais recente${updateInfo.latestVersion ? ` (v${updateInfo.latestVersion})` : ''}`
                    : updateInfo.error ?? 'Não foi possível verificar atualizações.'}
              </span>
            </span>
          </div>

          {updateInfo.releaseNotes ? (
            <div className="max-h-28 overflow-y-auto whitespace-pre-wrap rounded-input border border-border bg-bg p-2 text-[11px] leading-relaxed text-text-muted">
              {updateInfo.releaseNotes}
            </div>
          ) : null}

          {updateInfo.status === 'update-available' && updateInfo.downloadUrl ? (
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                href={updateInfo.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                download
                className="atoll-label inline-flex min-h-[30px] items-center gap-1.5 rounded-btn bg-primary px-2.5 py-1 text-[11px] text-on-primary transition-opacity hover:opacity-90"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                Baixar .zip ({browserTarget})
              </a>
              {updateInfo.releasePageUrl && updateInfo.releasePageUrl !== updateInfo.downloadUrl ? (
                <a
                  href={updateInfo.releasePageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="atoll-label inline-flex min-h-[30px] items-center gap-1 rounded-btn border border-border bg-bg px-2 py-1 text-[11px] text-text-muted transition-colors hover:border-border-focus hover:text-text-primary"
                >
                  Ver release
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              ) : null}
            </div>
          ) : null}

          <span className="text-[10px] text-text-muted">
            Última verificação: {formatCheckTime(updateInfo.checkedAt)}
          </span>
        </div>
      ) : null}

      <p className="rounded-btn border border-border bg-bg px-2.5 py-2 text-[11px] leading-relaxed text-text-muted">
        Por segurança do navegador, extensões locais não se sobrescrevem sozinhas: basta extrair o{' '}
        <code className="text-text-primary">.zip</code> na mesma pasta fixa (ou rodar{' '}
        <code className="text-text-primary">scripts/update-extension.ps1</code>) e clicar em{' '}
        <strong className="text-text-primary">Recarregar extensão</strong>.
      </p>
    </article>
  );
}
