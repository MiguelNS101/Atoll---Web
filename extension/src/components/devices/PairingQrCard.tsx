import {
  AlertCircle,
  ArrowRight,
  Check,
  Copy,
  Link2,
  QrCode,
  ShieldAlert,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState, type FormEvent } from 'react';
import type { PairingDriver } from '../../core/types';
import { useSync } from '../../sync/SyncProvider';
import { useTheme } from '../../theme/ThemeProvider';

interface PairingQrCardProps {
  onOpenSettings: () => void;
}

const DRIVER_LABELS: Record<PairingDriver, string> = {
  lan: 'LAN / Tailscale',
  supabase: 'Supabase (BYO)',
  firebase: 'Firebase (BYO)',
  gist: 'GitHub Gist',
};

const MISSING_SECRET_HINT: Record<PairingDriver, string> = {
  lan: 'Se o servidor exigir PIN, preencha-o em Ajustes.',
  supabase: 'Informe seu Email e Senha do Supabase em Ajustes para autenticar.',
  firebase: 'Informe seu Email e Senha do Firebase em Ajustes para autenticar.',
  gist: 'Informe seu GitHub Personal Access Token (escopo gist) em Ajustes.',
};

export function PairingQrCard({ onOpenSettings }: PairingQrCardProps) {
  const { theme } = useTheme();
  const { state, getPairingUri, applyPairingUri } = useSync();

  const [qrSvgDataUrl, setQrSvgDataUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [importUri, setImportUri] = useState<string>('');
  const [importFeedback, setImportFeedback] = useState<{
    tone: 'info' | 'error';
    message: string;
  } | null>(null);

  const pairingUri = state.isConfigured ? getPairingUri() : null;

  useEffect(() => {
    let active = true;

    if (!pairingUri) {
      setQrSvgDataUrl(null);
      return;
    }

    void QRCode.toString(pairingUri, {
      type: 'svg',
      margin: 2,
      color: {
        dark: theme.colors.primary,
        light: theme.colors.background,
      },
    })
      .then((svgMarkup) => {
        if (!active) return;
        setQrSvgDataUrl(
          `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`,
        );
      })
      .catch(() => {
        if (!active) return;
        setQrSvgDataUrl(null);
      });

    return () => {
      active = false;
    };
  }, [pairingUri, theme.colors.primary, theme.colors.background]);

  const prefix = theme.chrome.terminalChrome ? theme.chrome.commandPrefix : '';
  const statusPrefix = theme.chrome.terminalChrome ? theme.chrome.statusPrefix : '';

  const handleCopyUri = async () => {
    if (!pairingUri) return;
    try {
      await navigator.clipboard.writeText(pairingUri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setImportFeedback({
        tone: 'error',
        message: 'Não foi possível copiar o link de pareamento.',
      });
    }
  };

  const handleImportUri = async (e: FormEvent) => {
    e.preventDefault();
    setImportFeedback(null);
    const raw = importUri.trim();
    if (!raw) {
      setImportFeedback({
        tone: 'error',
        message: 'Cole um link válido iniciado por atoll://pair?v=2.',
      });
      return;
    }

    try {
      const payload = await applyPairingUri(raw);
      setImportUri('');
      setImportFeedback({
        tone: 'info',
        message: `Configuração ${DRIVER_LABELS[payload.driver]} importada. ${MISSING_SECRET_HINT[payload.driver]}`,
      });
    } catch (err) {
      setImportFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Link de pareamento inválido.',
      });
    }
  };

  return (
    <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <QrCode className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h2 className="atoll-heading atoll-label text-xs text-text-primary">
            {prefix}Pareamento Cross-Device (PC ↔ Android)
          </h2>
        </div>
        {state.activeDriver !== 'none' ? (
          <span className="atoll-label rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-text-muted whitespace-nowrap">
            {DRIVER_LABELS[state.activeDriver]}
          </span>
        ) : null}
      </div>

      {state.activeDriver === 'none' || !pairingUri ? (
        <div className="flex flex-col items-start gap-2.5 rounded-btn border border-border bg-bg p-3">
          <p className="text-xs text-text-muted">
            Escolha um provedor de sincronização (LAN, Supabase, Firebase ou GitHub Gist) para
            gerar o QR Code de pareamento entre dispositivos.
          </p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="atoll-label inline-flex min-h-[34px] items-center gap-1.5 rounded-btn bg-primary px-3 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90"
          >
            Configurar em Ajustes
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3">
          {qrSvgDataUrl ? (
            <div className="rounded-card border border-border bg-bg p-3">
              <img
                src={qrSvgDataUrl}
                alt="QR Code de pareamento Atoll"
                className="h-44 w-44 block"
              />
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => void handleCopyUri()}
            className="atoll-label inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Link copiado
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Copiar link de pareamento
              </>
            )}
          </button>

          <div className="flex items-start gap-2 rounded-btn border border-border bg-bg px-2.5 py-2 text-[11px] text-text-muted">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-secondary" aria-hidden="true" />
            <span>
              O QR Code transfere apenas a configuração pública do provedor. Senhas, tokens, PIN e
              a senha mestra E2EE devem ser digitados diretamente no outro dispositivo.
            </span>
          </div>
        </div>
      )}

      {/* Import pairing URI form */}
      <form
        onSubmit={(e) => void handleImportUri(e)}
        className="flex flex-col gap-2 border-t border-border pt-3"
      >
        <label
          htmlFor="atoll-import-pair-uri"
          className="atoll-label flex items-center gap-1.5 text-[11px] text-text-muted"
        >
          <Link2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          Importar link atoll://pair
        </label>
        <div className="flex items-center gap-2">
          <input
            id="atoll-import-pair-uri"
            type="text"
            placeholder="atoll://pair?v=2&d=..."
            value={importUri}
            onChange={(e) => setImportUri(e.target.value)}
            className="min-w-0 flex-1 rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          />
          <button
            type="submit"
            className="atoll-label inline-flex min-h-[34px] shrink-0 items-center justify-center rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus whitespace-nowrap"
          >
            Importar
          </button>
        </div>

        {importFeedback ? (
          <div
            role={importFeedback.tone === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-1.5 rounded-btn border px-2.5 py-2 text-xs ${
              importFeedback.tone === 'error'
                ? 'border-error bg-bg text-error'
                : 'border-border-focus bg-surface-elevated text-text-primary'
            }`}
          >
            {importFeedback.tone === 'error' ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : null}
            <span className="min-w-0 flex-1">
              {statusPrefix}
              {importFeedback.message}
            </span>
          </div>
        ) : null}
      </form>
    </article>
  );
}
