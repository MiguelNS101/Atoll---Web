import type { AtollThemePack } from './themeRegistry';

/**
 * Applies all CSS custom properties (--atoll-*) and data attributes from an
 * AtollThemePack to the document root element.
 */
export function applyThemeTokens(
  theme: AtollThemePack,
  root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null,
): void {
  if (!root) {
    return;
  }

  const vars: Record<string, string> = {
    '--atoll-bg': theme.colors.background,
    '--atoll-surface': theme.colors.surface,
    '--atoll-surface-elevated': theme.colors.surfaceElevated,
    '--atoll-primary': theme.colors.primary,
    '--atoll-on-primary': theme.colors.onPrimary,
    '--atoll-secondary': theme.colors.secondary,
    '--atoll-tertiary': theme.colors.tertiary,
    '--atoll-error': theme.colors.error,
    '--atoll-text-primary': theme.colors.textPrimary,
    '--atoll-text-muted': theme.colors.textMuted,
    '--atoll-border': theme.colors.border,
    '--atoll-border-focus': theme.colors.borderFocus,

    '--atoll-island-blue': theme.islandPalette.blue,
    '--atoll-island-purple': theme.islandPalette.purple,
    '--atoll-island-green': theme.islandPalette.green,
    '--atoll-island-orange': theme.islandPalette.orange,
    '--atoll-island-red': theme.islandPalette.red,
    '--atoll-island-cyan': theme.islandPalette.cyan,
    '--atoll-island-pink': theme.islandPalette.pink,
    '--atoll-island-yellow': theme.islandPalette.yellow,

    '--atoll-font-ui': theme.typography.fontStackWeb,
    '--atoll-font-size': `${theme.typography.baseSizePx}px`,
    '--atoll-heading-weight': String(theme.typography.headingWeight),

    '--atoll-radius-card': `${theme.shape.cardRadiusDp}px`,
    '--atoll-radius-btn': `${theme.shape.buttonRadiusDp}px`,
    '--atoll-radius-chip': `${theme.shape.chipRadiusDp}px`,
    '--atoll-radius-input': `${theme.shape.inputRadiusDp}px`,

    '--atoll-border-width': `${theme.surface.borderWidthDp}px`,
    '--atoll-elevation': String(theme.surface.elevationDp),

    '--atoll-card-padding': `${theme.density.cardPaddingDp}px`,
    '--atoll-list-gap': `${theme.density.listGapDp}px`,
    '--atoll-item-min-height': `${theme.density.itemMinHeightDp}px`,
  };

  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value);
  }

  root.dataset.themeMode = theme.mode;
  root.dataset.surfaceStyle = theme.surface.style;
  root.dataset.terminalChrome = String(theme.chrome.terminalChrome);
}
