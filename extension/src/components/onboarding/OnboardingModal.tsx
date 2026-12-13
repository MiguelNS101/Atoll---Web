import {
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  HardDrive,
  Layers,
  Palette,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTheme } from '../../theme/ThemeProvider';
import type { AtollThemePack } from '../../theme/themeRegistry';

interface OnboardingModalProps {
  isOpen: boolean;
  onComplete: () => void;
}

const TOTAL_STEPS = 4;

function getThemeLabel(pack: AtollThemePack): string {
  return pack.chrome.terminalChrome ? `${pack.displayName} (TUI)` : pack.displayName;
}

export function OnboardingModal({ isOpen, onComplete }: OnboardingModalProps) {
  const { theme, themeId, setThemeId, themes } = useTheme();
  const [step, setStep] = useState<number>(0);

  useEffect(() => {
    if (isOpen) {
      setStep(0);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onComplete();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onComplete]);

  if (!isOpen) {
    return null;
  }

  const prefix = theme.chrome.terminalChrome ? theme.chrome.commandPrefix : '';
  const isLastStep = step === TOTAL_STEPS - 1;

  const stepsMeta = [
    {
      icon: Layers,
      title: 'Ilhas Universais',
      description:
        'Capture abas abertas da janela atual em uma Ilha, estacione grupos inteiros para liberar RAM e restaure sua sessão sob demanda em qualquer navegador — com suporte nativo a tabGroups no Chromium e modo universal no Firefox.',
      highlights: [
        'Estacione abas sem perder o contexto',
        'Restaure sessões em um clique com ordem preservada',
        'Arquive uma ilha direto como pasta da Biblioteca',
      ],
    },
    {
      icon: Bookmark,
      title: 'Biblioteca & Busca Rápida',
      description:
        'Organize seus links em uma árvore real de pastas, navegue por domínios ou Smart Tags 100% offline e encontre qualquer ilha, aba ou favorito instantaneamente com o atalho global Ctrl+K.',
      highlights: [
        'Deduplicação automática de URLs e remoção de rastreadores UTM',
        'Smart Organizer local sem dependência de nuvem',
        'Ações em lote para mover, etiquetar ou limpar links',
      ],
    },
    {
      icon: HardDrive,
      title: 'Portabilidade & Privacidade',
      description:
        'Seus dados ficam 100% no seu dispositivo. Importe favoritos existentes via HTML Netscape ou JSON v2 (incluindo migração automática de backups legados v1) e exporte tudo quando quiser, sem lock-in.',
      highlights: [
        'Armazenamento local offline-first no IndexedDB',
        'Exportação padrão Netscape HTML e Backup completo JSON v2',
        'Pronto para sincronização criptografada BYOB entre PC e Android',
      ],
    },
    {
      icon: Palette,
      title: 'Visual do Seu Jeito',
      description:
        'Escolha o tema inicial do Atoll agora mesmo. Você pode trocar a qualquer instante pelo botão no cabeçalho ou na aba Ajustes.',
      highlights: [],
    },
  ] as const;

  const current = stepsMeta[step];
  const StepIcon = current.icon;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="atoll-onboarding-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg/90 p-card"
    >
      <div className="atoll-card flex w-full max-w-[360px] flex-col gap-list-gap rounded-card border border-border-focus bg-surface p-card">
        {/* Header with step counter & Skip */}
        <div className="flex items-center justify-between gap-2">
          <span className="atoll-label rounded-chip border border-border bg-surface-elevated px-2 py-0.5 text-[11px] tabular-nums text-text-muted">
            {step + 1}/{TOTAL_STEPS}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onComplete}
              className="atoll-label text-xs text-text-muted transition-colors hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            >
              Pular
            </button>
            <button
              type="button"
              onClick={onComplete}
              aria-label="Fechar guia de boas-vindas"
              className="inline-flex h-6 w-6 items-center justify-center rounded-btn text-text-muted hover:text-text-primary"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Visual Progress Segments */}
        <div className="grid grid-cols-4 gap-1.5" aria-hidden="true">
          {Array.from({ length: TOTAL_STEPS }, (_, idx) => (
            <span
              key={idx}
              className={`h-1 rounded-chip transition-colors ${
                idx <= step ? 'bg-primary' : 'bg-border'
              }`}
            />
          ))}
        </div>

        {/* Step Body */}
        <div className="flex flex-col gap-2.5 py-1">
          <div className="flex h-10 w-10 items-center justify-center rounded-btn border border-border bg-surface-elevated text-primary">
            <StepIcon className="h-5 w-5" aria-hidden="true" />
          </div>

          <h2
            id="atoll-onboarding-title"
            className="atoll-heading text-base text-text-primary"
          >
            {prefix}
            {current.title}
          </h2>

          <p className="text-xs leading-relaxed text-text-muted">
            {current.description}
          </p>

          {current.highlights.length > 0 ? (
            <ul className="flex flex-col gap-1.5 rounded-btn border border-border bg-bg p-2.5 text-xs text-text-primary">
              {current.highlights.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {/* Step 4 Interactive Theme Selector */}
          {step === 3 ? (
            <div
              className="flex flex-col gap-2"
              role="radiogroup"
              aria-label="Escolha o tema inicial"
            >
              {themes.map((pack) => {
                const isSelected = pack.id === themeId;
                return (
                  <button
                    key={pack.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setThemeId(pack.id)}
                    className={`atoll-item flex w-full items-center justify-between gap-2 rounded-btn border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus ${
                      isSelected
                        ? 'border-border-focus bg-surface-elevated'
                        : 'border-border bg-bg hover:border-border-focus'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="atoll-heading truncate text-xs text-text-primary">
                          {getThemeLabel(pack)}
                        </span>
                        {isSelected ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        ) : null}
                      </div>
                      <span className="text-[11px] text-text-muted">
                        {pack.mode === 'light' ? 'Claro' : 'Escuro'} · {pack.typography.family}
                      </span>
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
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Footer Controls */}
        <div className="flex items-center justify-between gap-2 border-t border-border pt-2.5">
          {step > 0 ? (
            <button
              type="button"
              onClick={() => setStep((prev) => Math.max(0, prev - 1))}
              className="atoll-label inline-flex min-h-[34px] items-center gap-1 rounded-btn border border-border bg-surface-elevated px-2.5 py-1.5 text-xs text-text-primary transition-colors hover:border-border-focus"
            >
              <ChevronLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Anterior
            </button>
          ) : (
            <span />
          )}

          {isLastStep ? (
            <button
              type="button"
              onClick={onComplete}
              className="atoll-label inline-flex min-h-[34px] items-center gap-1 rounded-btn bg-primary px-3.5 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90"
            >
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Começar
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStep((prev) => Math.min(TOTAL_STEPS - 1, prev + 1))}
              className="atoll-label inline-flex min-h-[34px] items-center gap-1 rounded-btn bg-primary px-3 py-1.5 text-xs text-on-primary transition-opacity hover:opacity-90"
            >
              Próximo
              <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
