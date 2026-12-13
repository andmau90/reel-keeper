import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { ThemeContext, type ThemePreference } from '../context';

interface ThemeProviderProps {
  children: ReactNode;
}

/** localStorage key holding the saved theme preference. */
const storageKey = 'reelkeeper.theme';

const parsePreference = (value: string | null): ThemePreference =>
  value === 'light' || value === 'dark' ? value : 'system';

const readPreference = (): ThemePreference => {
  try {
    return parsePreference(window.localStorage.getItem(storageKey));
  } catch (error) {
    console.warn('Impossibile leggere la preferenza del tema.', error);
    return 'system';
  }
};

const systemIsDark = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-color-scheme: dark)').matches;

/**
 * Provides the theme preference and applies the resolved theme as
 * `data-theme` on `<html>`. `system` follows the OS setting live. The
 * preference is persisted in localStorage and synced across tabs; storage
 * failures are logged and the in-memory preference still applies.
 */
export const ThemeProvider = ({ children }: ThemeProviderProps) => {
  const [preference, setCurrentPreference] = useState(readPreference);
  const [isSystemDark, setIsSystemDark] = useState(systemIsDark);
  const resolvedTheme =
    preference === 'system' ? (isSystemDark ? 'dark' : 'light') : preference;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) =>
      setIsSystemDark(event.matches);
    setIsSystemDark(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) {
        setCurrentPreference(readPreference());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setPreference = useCallback((next: ThemePreference) => {
    setCurrentPreference(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch (error) {
      console.warn('Impossibile salvare la preferenza del tema.', error);
    }
  }, []);

  const value = useMemo(
    () => ({ preference, resolvedTheme, setPreference }),
    [preference, resolvedTheme, setPreference],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
};
