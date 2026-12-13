import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getSelectedThemeId, setSelectedThemeId } from '../db/localSettings';
import { applyThemeTokens } from './applyTheme';
import {
  BUILT_IN_THEMES,
  DEFAULT_THEME_ID,
  resolveTheme,
  type AtollThemePack,
} from './themeRegistry';

export interface ThemeContextValue {
  theme: AtollThemePack;
  themeId: string;
  setThemeId: (nextThemeId: string) => void;
  themes: readonly AtollThemePack[];
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

// Apply default Clean Light tokens synchronously on module evaluation to prevent FOUC
applyThemeTokens(resolveTheme(DEFAULT_THEME_ID));

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeId, setThemeIdState] = useState<string>(DEFAULT_THEME_ID);

  const theme = useMemo(() => resolveTheme(themeId), [themeId]);

  useEffect(() => {
    let active = true;
    void getSelectedThemeId().then((storedId) => {
      if (!active) return;
      const resolved = resolveTheme(storedId);
      setThemeIdState(resolved.id);
      applyThemeTokens(resolved);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    applyThemeTokens(theme);
  }, [theme]);

  const setThemeId = useCallback((nextThemeId: string) => {
    const resolved = resolveTheme(nextThemeId);
    setThemeIdState(resolved.id);
    applyThemeTokens(resolved);
    void setSelectedThemeId(resolved.id);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeId: theme.id,
      setThemeId,
      themes: BUILT_IN_THEMES,
    }),
    [theme, setThemeId],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside a ThemeProvider');
  }
  return ctx;
}
