import cleanDarkJson from '@spec/themes/clean_dark.json';
import cleanLightJson from '@spec/themes/clean_light.json';
import cyberNeonJson from '@spec/themes/cyber_neon.json';

export type ThemeMode = 'light' | 'dark';
export type ThemeFontFamily = 'sans' | 'mono';
export type ThemeAndroidFontKey = 'system_sans' | 'jetbrains_mono';
export type ThemeSurfaceStyle = 'elevated' | 'outlined';
export type ThemeDensityPreset = 'comfortable' | 'compact';

export interface AtollThemeColors {
  background: string;
  surface: string;
  surfaceElevated: string;
  primary: string;
  onPrimary: string;
  secondary: string;
  tertiary: string;
  error: string;
  textPrimary: string;
  textMuted: string;
  border: string;
  borderFocus: string;
}

export interface AtollIslandPalette {
  blue: string;
  purple: string;
  green: string;
  orange: string;
  red: string;
  cyan: string;
  pink: string;
  yellow: string;
}

export interface AtollThemeTypography {
  family: ThemeFontFamily;
  fontStackWeb: string;
  fontKeyAndroid: ThemeAndroidFontKey;
  baseSizePx: number;
  headingWeight: 500 | 600 | 700;
  uppercaseLabels: boolean;
}

export interface AtollThemeShape {
  cardRadiusDp: number;
  buttonRadiusDp: number;
  chipRadiusDp: number;
  inputRadiusDp: number;
  widgetOuterRadiusPx: number;
  widgetInnerRadiusPx: number;
}

export interface AtollThemeSurface {
  style: ThemeSurfaceStyle;
  borderWidthDp: number;
  elevationDp: number;
}

export interface AtollThemeDensity {
  preset: ThemeDensityPreset;
  cardPaddingDp: number;
  listGapDp: number;
  itemMinHeightDp: number;
}

export interface AtollThemeChrome {
  terminalChrome: boolean;
  commandPrefix: string;
  statusPrefix: string;
  searchPlaceholder: string;
  blinkCursor: boolean;
}

export interface AtollThemePack {
  schemaVersion: 1;
  id: string;
  displayName: string;
  shortCode: string;
  mode: ThemeMode;
  colors: AtollThemeColors;
  islandPalette: AtollIslandPalette;
  typography: AtollThemeTypography;
  shape: AtollThemeShape;
  surface: AtollThemeSurface;
  density: AtollThemeDensity;
  chrome: AtollThemeChrome;
}

export const DEFAULT_THEME_ID = 'clean_light';

export const BUILT_IN_THEMES: readonly AtollThemePack[] = [
  cleanLightJson as AtollThemePack,
  cleanDarkJson as AtollThemePack,
  cyberNeonJson as AtollThemePack,
];

const THEME_BY_ID = new Map<string, AtollThemePack>(
  BUILT_IN_THEMES.map((theme) => [theme.id, theme]),
);

export function resolveTheme(id: string): AtollThemePack {
  return THEME_BY_ID.get(id) ?? THEME_BY_ID.get(DEFAULT_THEME_ID)!;
}
