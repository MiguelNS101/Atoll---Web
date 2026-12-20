import {
  AlertCircle,
  Check,
  Cloud,
  KeyRound,
  Loader2,
  Lock,
  LockOpen,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useSync } from '../../sync/SyncProvider';
import type { ActiveCloudDriverId } from '../../sync/syncConfigStorage';
import type { SyncDriverId } from '../../sync/types';
import { useTheme } from '../../theme/ThemeProvider';

interface DriverOption {
  id: SyncDriverId;
  label: string;
  hint: string;
}

const DRIVER_OPTIONS: readonly DriverOption[] = [
  { id: 'none', label: 'Local Apenas (Desativado)', hint: 'Sem envio para rede' },
  { id: 'lan', label: 'LAN / Tailscale', hint: 'Rede local ou VPN' },
  { id: 'supabase', label: 'Supabase (BYO)', hint: 'PostgreSQL + Realtime' },
  { id: 'firebase', label: 'Firebase (BYO)', hint: 'Firestore REST' },
  { id: 'gist', label: 'GitHub Gist', hint: 'Gist privado JSON' },
];

function formatLastSyncTime(timestamp: number | null): string {
  if (!timestamp) return 'Nunca sincronizado';
  try {
    return new Date(timestamp).toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return 'Sincronizado';
  }
}

export function SyncSettingsCard() {
  const { theme } = useTheme();
  const {
    state,
    settings,
    outboxCount,
    setActiveDriver,
    saveDriverConfig,
    createGistVault,
    testCurrentConnection,
    syncNow,
    setupE2ee,
    unlockE2ee,
    lockE2ee,
    disableE2ee,
  } = useSync();

  const [selectedDriver, setSelectedDriver] = useState<SyncDriverId>(state.activeDriver);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [savingConfig, setSavingConfig] = useState<boolean>(false);
  const [testing, setTesting] = useState<boolean>(false);
  const [creatingGist, setCreatingGist] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'error'; message: string } | null>(
    null,
  );

  // E2EE local form state (never persisted)
  const [newPassphrase, setNewPassphrase] = useState<string>('');
  const [confirmPassphrase, setConfirmPassphrase] = useState<string>('');
  const [unlockPassphrase, setUnlockPassphrase] = useState<string>('');
  const [e2eeBusy, setE2eeBusy] = useState<boolean>(false);
  const [confirmDisableE2ee, setConfirmDisableE2ee] = useState<boolean>(false);
  const [e2eeFeedback, setE2eeFeedback] = useState<{
    tone: 'info' | 'error';
    message: string;
  } | null>(null);

  useEffect(() => {
    setSelectedDriver(state.activeDriver);
  }, [state.activeDriver]);

  useEffect(() => {
    if (selectedDriver === 'none') {
      setDraft({});
      return;
    }
    const existing = settings.driverConfigs[selectedDriver] ?? {};
    setDraft({
      ...(selectedDriver === 'gist' && !existing.filename
        ? { filename: 'atoll-vault.v2.json' }
        : {}),
      ...existing,
    });
  }, [selectedDriver, settings.driverConfigs]);

  const prefix = theme.chrome.terminalChrome ? theme.chrome.commandPrefix : '';
  const statusPrefix = theme.chrome.terminalChrome ? theme.chrome.statusPrefix : '';

  const updateField = (key: string, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectDriver = async (driverId: SyncDriverId) => {
    setSelectedDriver(driverId);
    setFeedback(null);
    if (driverId === 'none') {
      await setActiveDriver('none');
      setFeedback({ tone: 'info', message: 'Sincronização desativada (modo local apenas).' });
      return;
    }
    const existing = settings.driverConfigs[driverId];
    if (existing && Object.keys(existing).length > 0) {
      await setActiveDriver(driverId);
    }
  };

  const persistCurrentDraft = async (): Promise<boolean> => {
    if (selectedDriver === 'none') return false;
    setSavingConfig(true);
    setFeedback(null);
    try {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(draft)) {
        const val = k === 'password' ? v : v.trim();
        if (val.length > 0) {
          cleaned[k] = val;
        }
      }
      if (selectedDriver === 'gist' && !cleaned.filename) {
        cleaned.filename = 'atoll-vault.v2.json';
      }
      const next = await saveDriverConfig(selectedDriver as ActiveCloudDriverId, cleaned, {
        activate: true,
      });
      if (!next.isConfigured) {
        setFeedback({
          tone: 'error',
          message: 'Configuração salva, mas faltam campos obrigatórios para ativar este provedor.',
        });
        return false;
      }
      setFeedback({ tone: 'info', message: 'Configuração de sincronização salva.' });
      return true;
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Falha ao salvar configuração.',
      });
      return false;
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await persistCurrentDraft();
  };

  const handleCreatePrivateGist = async () => {
    const token = (draft.token ?? '').trim();
    if (!token) {
      setFeedback({
        tone: 'error',
        message: 'Informe seu Personal Access Token do GitHub (escopo gist) antes de criar.',
      });
      return;
    }
    setCreatingGist(true);
    setFeedback(null);
    try {
      const filename = (draft.filename ?? '').trim() || 'atoll-vault.v2.json';
      const created = await createGistVault(token, filename);
      setDraft((prev) => ({
        ...prev,
        gistId: created.gistId,
        filename,
      }));
      setFeedback({
        tone: 'info',
        message: `Gist privado criado e vinculado (${created.gistId}).`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Não foi possível criar o Gist privado.',
      });
    } finally {
      setCreatingGist(false);
    }
  };

  const handleTestConnection = async () => {
    if (selectedDriver === 'none') return;
    setTesting(true);
    setFeedback(null);
    try {
      const savedOk = await persistCurrentDraft();
      if (!savedOk) return;
      const result = await testCurrentConnection();
      if (result.ok) {
        const latencyText =
          typeof result.latencyMs === 'number' ? ` (${Math.round(result.latencyMs)} ms)` : '';
        setFeedback({
          tone: 'info',
          message: `${result.message ?? 'Conexão verificada com sucesso'}${latencyText}`,
        });
      } else {
        setFeedback({
          tone: 'error',
          message: result.error ?? 'Falha ao conectar ao provedor.',
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleSyncNow = async () => {
    setFeedback(null);
    const report = await syncNow();
    if (report) {
      setFeedback({
        tone: 'info',
        message: `Sync concluído: ${report.pushedCount} enviados, ${report.appliedCount} aplicados.`,
      });
    }
  };

  const handleActivateE2ee = async (e: FormEvent) => {
    e.preventDefault();
    setE2eeFeedback(null);
    if (newPassphrase.trim().length < 4) {
      setE2eeFeedback({
        tone: 'error',
        message: 'Defina uma senha mestra com pelo menos 4 caracteres.',
      });
      return;
    }
    if (newPassphrase !== confirmPassphrase) {
      setE2eeFeedback({
        tone: 'error',
        message: 'A confirmação da senha mestra não confere.',
      });
      return;
    }
    setE2eeBusy(true);
    try {
      await setupE2ee(newPassphrase);
      setNewPassphrase('');
      setConfirmPassphrase('');
      setE2eeFeedback({
        tone: 'info',
        message: 'E2EE ativada e destravada nesta sessão.',
      });
    } catch (err) {
      setE2eeFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Falha ao ativar E2EE.',
      });
    } finally {
      setE2eeBusy(false);
    }
  };

  const handleUnlockE2ee = async (e: FormEvent) => {
    e.preventDefault();
    setE2eeFeedback(null);
    if (!unlockPassphrase.trim()) {
      setE2eeFeedback({ tone: 'error', message: 'Digite sua senha mestra E2EE.' });
      return;
    }
    setE2eeBusy(true);
    try {
      await unlockE2ee(unlockPassphrase);
      setUnlockPassphrase('');
      setE2eeFeedback({ tone: 'info', message: 'Cofre E2EE destravado para esta sessão.' });
    } catch (err) {
      setE2eeFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Senha mestra incorreta.',
      });
    } finally {
      setE2eeBusy(false);
    }
  };

  const handleDisableE2ee = async () => {
    if (!confirmDisableE2ee) {
      setConfirmDisableE2ee(true);
      return;
    }
    setE2eeBusy(true);
    try {
      await disableE2ee();
      setConfirmDisableE2ee(false);
      setE2eeFeedback({
        tone: 'info',
        message: 'E2EE desativada. Novos envios serão sincronizados em texto plano.',
      });
    } finally {
      setE2eeBusy(false);
    }
  };

  const e2eeStatusLabel = !state.e2eeEnabled
    ? 'Desativada'
    : state.e2eeUnlocked
      ? 'Ativa (Destravada)'
      : 'Ativa (Bloqueada)';

  return (
    <article className="atoll-card flex flex-col gap-list-gap rounded-card border border-border bg-surface p-card">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <h2 className="atoll-heading atoll-label text-xs text-text-primary">
            {prefix}Sincronização BYOB &amp; E2EE
          </h2>
        </div>
        <span className="atoll-label rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] tabular-nums text-text-muted whitespace-nowrap">
          {state.activeDriver === 'none'
            ? 'Local'
            : state.status === 'syncing'
              ? 'Sincronizando...'
              : state.status === 'locked'
                ? 'Bloqueado'
                : state.status === 'error'
                  ? 'Erro'
                  : outboxCount > 0
                    ? `${outboxCount} pendente${outboxCount > 1 ? 's' : ''}`
                    : 'Pronto'}
        </span>
      </div>

      {/* Provider Selector */}
      <div className="flex flex-col gap-1.5">
        <label
          htmlFor="atoll-sync-driver"
          className="atoll-label text-[11px] text-text-muted"
        >
          Provedor de Sincronização (BYOB)
        </label>
        <select
          id="atoll-sync-driver"
          value={selectedDriver}
          onChange={(e) => void handleSelectDriver(e.target.value as SyncDriverId)}
          className="w-full rounded-input border border-border bg-surface-elevated px-2.5 py-2 text-xs text-text-primary focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
        >
          {DRIVER_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.label} — {opt.hint}
            </option>
          ))}
        </select>
      </div>

      {/* Dynamic Driver Form */}
      {selectedDriver !== 'none' ? (
        <form onSubmit={(e) => void handleSaveSubmit(e)} className="flex flex-col gap-2.5">
          {selectedDriver === 'lan' ? (
            <>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">
                  Endereço Wi-Fi (principal)
                </label>
                <input
                  type="url"
                  required
                  placeholder="http://192.168.1.50:8080"
                  value={draft.baseUrl ?? ''}
                  onChange={(e) => updateField('baseUrl', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">
                  Endereço Tailscale (fallback opcional)
                </label>
                <input
                  type="url"
                  placeholder="http://100.x.y.z:8080"
                  value={draft.fallbackUrl ?? ''}
                  onChange={(e) => updateField('fallbackUrl', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">
                  PIN de acesso (opcional)
                </label>
                <input
                  type="password"
                  placeholder="Ex.: 4821"
                  value={draft.pin ?? ''}
                  onChange={(e) => updateField('pin', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
            </>
          ) : null}

          {selectedDriver === 'supabase' ? (
            <>
              <p className="rounded-btn border border-border bg-bg px-2.5 py-2 text-[11px] text-text-muted">
                Execute o script{' '}
                <code className="text-text-primary">backend-templates/supabase-migration.sql</code>{' '}
                no SQL Editor do seu projeto Supabase antes de conectar.
              </p>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">Project URL</label>
                <input
                  type="url"
                  required
                  placeholder="https://seu-projeto.supabase.co"
                  value={draft.url ?? ''}
                  onChange={(e) => updateField('url', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">Anon Key</label>
                <input
                  type="text"
                  required
                  placeholder="eyJhbGciOi..."
                  value={draft.anonKey ?? ''}
                  onChange={(e) => updateField('anonKey', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="atoll-label text-[11px] text-text-muted">Email</label>
                  <input
                    type="email"
                    placeholder="voce@email.com"
                    value={draft.email ?? ''}
                    onChange={(e) => updateField('email', e.target.value)}
                    className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="atoll-label text-[11px] text-text-muted">Senha</label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={draft.password ?? ''}
                    onChange={(e) => updateField('password', e.target.value)}
                    className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                  />
                </div>
              </div>
            </>
          ) : null}

          {selectedDriver === 'firebase' ? (
            <>
              <p className="rounded-btn border border-border bg-bg px-2.5 py-2 text-[11px] text-text-muted">
                Publique as regras{' '}
                <code className="text-text-primary">backend-templates/firestore.rules</code> no
                Cloud Firestore do seu projeto Firebase antes de conectar.
              </p>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">Project ID</label>
                <input
                  type="text"
                  required
                  placeholder="meu-atoll-sync"
                  value={draft.projectId ?? ''}
                  onChange={(e) => updateField('projectId', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">Web API Key</label>
                <input
                  type="text"
                  required
                  placeholder="AIzaSy..."
                  value={draft.apiKey ?? ''}
                  onChange={(e) => updateField('apiKey', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <label className="atoll-label text-[11px] text-text-muted">Email</label>
                  <input
                    type="email"
                    placeholder="voce@email.com"
                    value={draft.email ?? ''}
                    onChange={(e) => updateField('email', e.target.value)}
                    className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label className="atoll-label text-[11px] text-text-muted">Senha</label>
                  <input
                    type="password"
                    placeholder="••••••••"
                    value={draft.password ?? ''}
                    onChange={(e) => updateField('password', e.target.value)}
                    className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                  />
                </div>
              </div>
            </>
          ) : null}

          {selectedDriver === 'gist' ? (
            <>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">
                  Personal Access Token (escopo gist)
                </label>
                <input
                  type="password"
                  required
                  placeholder="ghp_..."
                  value={draft.token ?? ''}
                  onChange={(e) => updateField('token', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="atoll-label text-[11px] text-text-muted">Gist ID</label>
                  <button
                    type="button"
                    disabled={creatingGist}
                    onClick={() => void handleCreatePrivateGist()}
                    className="atoll-label inline-flex items-center gap-1 text-[11px] text-primary hover:underline disabled:opacity-50"
                  >
                    {creatingGist ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3 w-3" aria-hidden="true" />
                    )}
                    Criar Gist privado agora
                  </button>
                </div>
                <input
                  type="text"
                  placeholder="Deixe vazio e clique em Criar Gist privado"
                  value={draft.gistId ?? ''}
                  onChange={(e) => updateField('gistId', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="atoll-label text-[11px] text-text-muted">Nome do arquivo</label>
                <input
                  type="text"
                  placeholder="atoll-vault.v2.json"
                  value={draft.filename ?? 'atoll-vault.v2.json'}
                  onChange={(e) => updateField('filename', e.target.value)}
                  className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                />
              </div>
            </>
          ) : null}

          <button
            type="submit"
            disabled={savingConfig}
            className="atoll-label inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            {savingConfig ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
            )}
            Salvar configuração
          </button>

          {/* Action Bar: Test Connection & Sync Now */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={testing || savingConfig}
              onClick={() => void handleTestConnection()}
              className="atoll-label inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-btn border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
              ) : (
                <Wifi className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
              )}
              Testar conexão
            </button>

            <button
              type="button"
              disabled={state.status === 'syncing' || !state.isConfigured}
              onClick={() => void handleSyncNow()}
              className="atoll-label inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-btn bg-primary px-2.5 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${state.status === 'syncing' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {state.status === 'syncing' ? 'Sincronizando' : 'Sincronizar agora'}
            </button>
          </div>

          <div className="flex items-center justify-between text-[11px] text-text-muted">
            <span>
              {statusPrefix}Último sync: {formatLastSyncTime(state.lastSyncAt)}
            </span>
            {state.realtimeConnected ? (
              <span className="atoll-label text-primary">Realtime ativo</span>
            ) : null}
          </div>
        </form>
      ) : (
        <p className="text-xs text-text-muted">
          Seus dados permanecem 100% locais neste navegador até você escolher um provedor LAN ou
          nuvem própria (BYOB).
        </p>
      )}

      {/* Feedback / Sync Error */}
      {feedback || state.lastError ? (
        <div
          role={feedback?.tone === 'error' || (!feedback && state.lastError) ? 'alert' : 'status'}
          className={`flex items-start gap-1.5 rounded-btn border px-2.5 py-2 text-xs ${
            feedback?.tone === 'error' || (!feedback && state.lastError)
              ? 'border-error bg-bg text-error'
              : 'border-border-focus bg-surface-elevated text-text-primary'
          }`}
        >
          {feedback?.tone === 'error' || (!feedback && state.lastError) ? (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : null}
          <span className="min-w-0 flex-1">
            {statusPrefix}
            {feedback ? feedback.message : state.lastError}
          </span>
        </div>
      ) : null}

      {/* E2EE Subsection */}
      <div className="flex flex-col gap-2.5 border-t border-border pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {!state.e2eeEnabled ? (
              <Shield className="h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
            ) : state.e2eeUnlocked ? (
              <ShieldCheck className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            ) : (
              <ShieldAlert className="h-4 w-4 shrink-0 text-error" aria-hidden="true" />
            )}
            <h3 className="atoll-heading atoll-label text-xs text-text-primary">
              Criptografia Ponta-a-Ponta (E2EE)
            </h3>
          </div>
          <span className="atoll-label rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] text-text-muted whitespace-nowrap">
            {e2eeStatusLabel}
          </span>
        </div>

        {/* E2EE Disabled -> Setup Form */}
        {!state.e2eeEnabled ? (
          <form onSubmit={(e) => void handleActivateE2ee(e)} className="flex flex-col gap-2">
            <p className="text-[11px] text-text-muted">
              A senha mestra nunca é salva no disco nem vai no QR Code. Todos os registros são
              cifrados localmente com AES-256-GCM antes de sair do navegador.
            </p>
            <input
              type="password"
              placeholder="Definir senha mestra E2EE"
              value={newPassphrase}
              onChange={(e) => setNewPassphrase(e.target.value)}
              className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            />
            <input
              type="password"
              placeholder="Confirmar senha mestra"
              value={confirmPassphrase}
              onChange={(e) => setConfirmPassphrase(e.target.value)}
              className="w-full rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            />
            <button
              type="submit"
              disabled={e2eeBusy}
              className="atoll-label inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus disabled:opacity-50"
            >
              {e2eeBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
              ) : (
                <KeyRound className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              )}
              Ativar E2EE
            </button>
          </form>
        ) : null}

        {/* E2EE Locked -> Unlock Form */}
        {state.e2eeEnabled && !state.e2eeUnlocked ? (
          <form onSubmit={(e) => void handleUnlockE2ee(e)} className="flex flex-col gap-2">
            <p className="text-[11px] text-text-muted">
              O cofre E2EE está bloqueado nesta sessão. Nenhum dado é enviado até você destravar.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="password"
                placeholder="Digite sua senha mestra"
                value={unlockPassphrase}
                onChange={(e) => setUnlockPassphrase(e.target.value)}
                className="min-w-0 flex-1 rounded-input border border-border bg-bg px-2.5 py-1.5 text-xs text-text-primary placeholder:text-text-muted focus-visible:border-border-focus focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
              />
              <button
                type="submit"
                disabled={e2eeBusy}
                className="atoll-label inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 rounded-btn bg-primary px-3 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                {e2eeBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <LockOpen className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Destravar cofre
              </button>
            </div>
          </form>
        ) : null}

        {/* E2EE Unlocked -> Lock & Disable Actions */}
        {state.e2eeEnabled && state.e2eeUnlocked ? (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  lockE2ee();
                  setConfirmDisableE2ee(false);
                  setE2eeFeedback({ tone: 'info', message: 'Sessão E2EE bloqueada.' });
                }}
                className="atoll-label inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-btn border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus"
              >
                <Lock className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                Bloquear sessão
              </button>

              <button
                type="button"
                disabled={e2eeBusy}
                onClick={() => void handleDisableE2ee()}
                className={`atoll-label inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-btn border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-50 ${
                  confirmDisableE2ee
                    ? 'border-error bg-bg text-error'
                    : 'border-border bg-bg text-text-muted hover:border-error hover:text-error'
                }`}
              >
                {confirmDisableE2ee ? 'Confirmar desativação' : 'Desativar E2EE'}
              </button>
            </div>
            {confirmDisableE2ee ? (
              <p className="text-[11px] text-error">
                Atenção: ao desativar a E2EE, novos envios de sincronização irão em texto plano.
              </p>
            ) : null}
          </div>
        ) : null}

        {e2eeFeedback ? (
          <div
            role={e2eeFeedback.tone === 'error' ? 'alert' : 'status'}
            className={`rounded-btn border px-2.5 py-1.5 text-xs ${
              e2eeFeedback.tone === 'error'
                ? 'border-error bg-bg text-error'
                : 'border-border-focus bg-surface-elevated text-text-primary'
            }`}
          >
            {statusPrefix}
            {e2eeFeedback.message}
          </div>
        ) : null}
      </div>
    </article>
  );
}
