import {
  AlertCircle,
  Download,
  File as FileIcon,
  HardDrive,
  Loader2,
  RefreshCw,
  Smartphone,
  Trash2,
  UploadCloud,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import type { LanServerMeta, TransferFileMeta } from '../../sync/adapters/lanSyncAdapter';
import { useSync } from '../../sync/SyncProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { PairingQrCard } from './PairingQrCard';

interface DevicesViewProps {
  onOpenSettings: () => void;
}

const FILE_POLL_INTERVAL_MS = 6_000;

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function triggerBinaryDownload(fileName: string, data: Uint8Array): void {
  const exactCopy = new Uint8Array(data.byteLength);
  exactCopy.set(data);
  const blob = new Blob([exactCopy.buffer], { type: 'application/octet-stream' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function DevicesView({ onOpenSettings }: DevicesViewProps) {
  const { theme } = useTheme();
  const { state, settings, saveDriverConfig, getActiveLanAdapter } = useSync();

  const [lanUrl, setLanUrl] = useState<string>(settings.driverConfigs.lan?.baseUrl ?? '');
  const [lanPin, setLanPin] = useState<string>(settings.driverConfigs.lan?.pin ?? '');
  const [connecting, setConnecting] = useState<boolean>(false);
  const [connectedMeta, setConnectedMeta] = useState<LanServerMeta | null>(null);
  const [files, setFiles] = useState<TransferFileMeta[]>([]);
  const [uploading, setUploading] = useState<boolean>(false);
  const [dragOver, setDragOver] = useState<boolean>(false);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [busyFileName, setBusyFileName] = useState<string | null>(null);
  const [hubFeedback, setHubFeedback] = useState<{
    tone: 'info' | 'error';
    message: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLanUrl(settings.driverConfigs.lan?.baseUrl ?? '');
    setLanPin(settings.driverConfigs.lan?.pin ?? '');
  }, [settings.driverConfigs.lan?.baseUrl, settings.driverConfigs.lan?.pin]);

  const refreshFiles = useCallback(async () => {
    const lan = getActiveLanAdapter();
    if (!lan) return;
    try {
      const list = await lan.listFiles();
      setFiles(list);
    } catch {
      // Keep previous list on transient poll failure
    }
  }, [getActiveLanAdapter]);

  const connectToLanServer = useCallback(async () => {
    const lan = getActiveLanAdapter();
    if (!lan) {
      setConnectedMeta(null);
      setFiles([]);
      return;
    }

    setConnecting(true);
    setHubFeedback(null);
    try {
      const conn = await lan.testConnection();
      if (!conn.ok) {
        setConnectedMeta(null);
        setFiles([]);
        setHubFeedback({
          tone: 'error',
          message: conn.error ?? 'Não foi possível conectar ao servidor LAN.',
        });
        return;
      }

      const [meta, listed] = await Promise.all([lan.getServerMeta(), lan.listFiles()]);
      setConnectedMeta(meta);
      setFiles(listed);
      setHubFeedback({
        tone: 'info',
        message: conn.message ?? 'Conectado ao servidor LAN.',
      });
    } catch (err) {
      setConnectedMeta(null);
      setFiles([]);
      setHubFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Falha ao conectar ao servidor LAN.',
      });
    } finally {
      setConnecting(false);
    }
  }, [getActiveLanAdapter]);

  // Auto-poll listFiles() every 6s while connected and tab is open
  useEffect(() => {
    if (!connectedMeta) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshFiles();
    }, FILE_POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [connectedMeta, refreshFiles]);

  const handleSaveAndConnect = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUrl = lanUrl.trim();
    if (!trimmedUrl) {
      setHubFeedback({
        tone: 'error',
        message: 'Informe a URL do servidor LAN ou IP Tailscale (ex.: http://192.168.1.50:8080).',
      });
      return;
    }

    setConnecting(true);
    setHubFeedback(null);
    try {
      const nextConfig: Record<string, string> = { baseUrl: trimmedUrl };
      if (lanPin.trim().length > 0) {
        nextConfig.pin = lanPin.trim();
      }
      await saveDriverConfig('lan', nextConfig, {
        activate: state.activeDriver === 'none' || state.activeDriver === 'lan',
      });
      await connectToLanServer();
    } catch (err) {
      setConnecting(false);
      setHubFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'URL do servidor LAN inválida.',
      });
    }
  };

  const uploadFileList = async (incomingFiles: FileList | File[]) => {
    const lan = getActiveLanAdapter();
    if (!lan || incomingFiles.length === 0) return;

    setUploading(true);
    setHubFeedback(null);
    let uploadedCount = 0;

    try {
      for (const file of Array.from(incomingFiles)) {
        const buffer = await file.arrayBuffer();
        await lan.uploadFile({ name: file.name, data: buffer });
        uploadedCount += 1;
      }
      await refreshFiles();
      setHubFeedback({
        tone: 'info',
        message:
          uploadedCount === 1
            ? '1 arquivo enviado para o celular.'
            : `${uploadedCount} arquivos enviados para o celular.`,
      });
    } catch (err) {
      setHubFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Falha ao enviar arquivo.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleFileInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files;
    event.target.value = '';
    if (!selected || selected.length === 0) return;
    await uploadFileList(selected);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (!event.dataTransfer.files || event.dataTransfer.files.length === 0) {
      return;
    }
    await uploadFileList(event.dataTransfer.files);
  };

  const handleDownloadFile = async (fileName: string) => {
    const lan = getActiveLanAdapter();
    if (!lan) return;
    setBusyFileName(fileName);
    setHubFeedback(null);
    try {
      const bytes = await lan.downloadFile(fileName);
      triggerBinaryDownload(fileName, bytes);
    } catch (err) {
      setHubFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : `Erro ao baixar "${fileName}".`,
      });
    } finally {
      setBusyFileName(null);
    }
  };

  const handleDeleteFile = async (fileName: string) => {
    if (confirmDeleteName !== fileName) {
      setConfirmDeleteName(fileName);
      return;
    }
    const lan = getActiveLanAdapter();
    if (!lan) return;

    setBusyFileName(fileName);
    setHubFeedback(null);
    try {
      await lan.deleteFile(fileName);
      setConfirmDeleteName(null);
      await refreshFiles();
      setHubFeedback({ tone: 'info', message: `Arquivo "${fileName}" removido.` });
    } catch (err) {
      setHubFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : `Erro ao excluir "${fileName}".`,
      });
    } finally {
      setBusyFileName(null);
    }
  };

  const prefix = theme.chrome.terminalChrome ? theme.chrome.commandPrefix : '';
  const statusPrefix = theme.chrome.terminalChrome ? theme.chrome.statusPrefix : '';

  return (
    <section className="flex flex-col gap-list-gap">
      {/* Card 1: Cross-Device QR Pairing */}
      <PairingQrCard onOpenSettings={onOpenSettings} />

      {/* Card 2: LAN Connection & File Transfer Hub */}
      <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <h2 className="atoll-heading atoll-label text-xs text-text-primary">
              {prefix}Conexão LAN &amp; Hub de Arquivos
            </h2>
          </div>
          <span className="atoll-label inline-flex items-center gap-1 rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-text-muted whitespace-nowrap">
            {connectedMeta ? (
              <>
                <Wifi className="h-3 w-3 text-primary" aria-hidden="true" />
                Conectado
              </>
            ) : (
              <>
                <WifiOff className="h-3 w-3 text-text-muted" aria-hidden="true" />
                Offline
              </>
            )}
          </span>
        </div>

        {/* Quick LAN URL + PIN form */}
        <form onSubmit={(e) => void handleSaveAndConnect(e)} className="flex flex-col gap-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="url"
              placeholder="http://192.168.1.50:8080"
              value={lanUrl}
              onChange={(e) => setLanUrl(e.target.value)}
              aria-label="URL do celular na rede local ou Tailscale"
              className="rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:col-span-2"
            />
            <input
              type="password"
              placeholder="PIN (opcional)"
              value={lanPin}
              onChange={(e) => setLanPin(e.target.value)}
              aria-label="PIN do servidor LAN"
              className="rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            />
          </div>

          <button
            type="submit"
            disabled={connecting}
            className="atoll-label inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-btn bg-primary px-3 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {connecting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {connectedMeta ? 'Atualizar conexão LAN' : 'Conectar ao celular'}
          </button>
        </form>

        {hubFeedback ? (
          <div
            role={hubFeedback.tone === 'error' ? 'alert' : 'status'}
            className={`flex items-start gap-1.5 rounded-btn border px-2.5 py-2 text-xs ${
              hubFeedback.tone === 'error'
                ? 'border-error bg-bg text-error'
                : 'border-border-focus bg-surface-elevated text-text-primary'
            }`}
          >
            {hubFeedback.tone === 'error' ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            ) : null}
            <span className="min-w-0 flex-1">
              {statusPrefix}
              {hubFeedback.message}
            </span>
          </div>
        ) : null}

        {connectedMeta ? (
          <div className="flex flex-col gap-3">
            {/* Drag-and-Drop Upload Zone */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => void handleFileInputChange(e)}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => void handleDrop(e)}
              className={`flex flex-col items-center justify-center gap-2 rounded-card border border-dashed px-3 py-4 text-center transition-colors ${
                dragOver
                  ? 'border-border-focus bg-surface-elevated'
                  : 'border-border bg-bg'
              }`}
            >
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
              ) : (
                <UploadCloud className="h-5 w-5 text-primary" aria-hidden="true" />
              )}
              <p className="text-xs text-text-primary">
                {uploading
                  ? 'Enviando arquivo para o celular...'
                  : 'Arraste arquivos aqui para enviar ao celular'}
              </p>
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="atoll-label inline-flex min-h-[30px] items-center gap-1 rounded-btn border border-border bg-surface px-2.5 py-1 text-[11px] text-text-primary hover:border-border-focus disabled:opacity-50"
              >
                Selecionar arquivos
              </button>
            </div>

            {/* File List on Device */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="atoll-label text-[11px] text-text-muted">
                  Arquivos no celular ({files.length})
                </span>
                {connectedMeta.deviceName ? (
                  <span className="truncate text-[11px] text-text-muted">
                    {connectedMeta.deviceName}
                  </span>
                ) : null}
              </div>

              {files.length === 0 ? (
                <p className="rounded-btn border border-border bg-bg px-3 py-2.5 text-xs text-text-muted">
                  Nenhum arquivo disponível no Hub LAN ainda.
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {files.map((item) => {
                    const isBusy = busyFileName === item.name;
                    const isConfirming = confirmDeleteName === item.name;
                    return (
                      <li
                        key={item.name}
                        className="flex items-center justify-between gap-2 rounded-btn border border-border bg-bg px-2.5 py-2"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <FileIcon
                            className="h-4 w-4 shrink-0 text-secondary"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div
                              className="truncate text-xs text-text-primary"
                              title={item.name}
                            >
                              {item.name}
                            </div>
                            <div className="text-[11px] tabular-nums text-text-muted">
                              {formatFileSize(item.size)}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDownloadFile(item.name)}
                            title="Baixar arquivo"
                            aria-label={`Baixar ${item.name}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-btn border border-border bg-surface-elevated text-text-primary hover:border-border-focus disabled:opacity-50"
                          >
                            <Download className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteFile(item.name)}
                            title={isConfirming ? 'Clique novamente para excluir' : 'Excluir arquivo'}
                            aria-label={`Excluir ${item.name}`}
                            className={`inline-flex h-7 items-center justify-center rounded-btn border px-2 text-[11px] disabled:opacity-50 ${
                              isConfirming
                                ? 'border-error bg-surface text-error'
                                : 'w-7 border-border bg-surface-elevated text-text-muted hover:border-error hover:text-error'
                            }`}
                          >
                            {isConfirming ? (
                              'Confirmar'
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-2.5 rounded-btn border border-border bg-bg p-3">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <p className="text-xs text-text-muted">
              Ative o servidor Wi-Fi no app Android na mesma rede local ou informe o IP Tailscale
              (ex.: <code className="text-text-primary">http://100.x.y.z:8080</code>) para enviar e
              baixar arquivos diretamente sem nuvem.
            </p>
          </div>
        )}
      </article>
    </section>
  );
}
