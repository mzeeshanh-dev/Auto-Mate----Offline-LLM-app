import React, { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import { useColorScheme } from 'react-native';
import type { SettingsService } from '../../modules/settings/SettingsService';
import { buildTheme, resolveScheme, type Theme } from './tokens';

const ThemeContext = createContext<Theme>(buildTheme('light'));

export function ThemeProvider({
  settings,
  children,
}: {
  settings: SettingsService;
  children: React.ReactNode;
}): React.JSX.Element {
  const system = useColorScheme();
  const appSettings = useSyncExternalStore(settings.state.subscribe, settings.state.getSnapshot);
  const scheme = resolveScheme(appSettings.themeMode, system);
  const theme = useMemo(() => buildTheme(scheme), [scheme]);
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

/** Static theme provider used before services exist (boot/error screens) and in tests. */
export function StaticThemeProvider({
  scheme,
  children,
}: {
  scheme?: 'light' | 'dark';
  children: React.ReactNode;
}): React.JSX.Element {
  const system = useColorScheme();
  const theme = useMemo(
    () => buildTheme(scheme ?? resolveScheme('system', system)),
    [scheme, system],
  );
  return <ThemeContext.Provider value={theme}>{children}</ThemeContext.Provider>;
}

export function useTheme(): Theme {
  return useContext(ThemeContext);
}
