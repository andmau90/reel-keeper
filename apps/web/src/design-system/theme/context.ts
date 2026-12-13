import { createContext } from 'react';

/** User-chosen theme; `system` defers to the OS. */
export type ThemePreference = 'system' | 'light' | 'dark';

/** Value exposed by `ThemeProvider`. */
export interface ThemeContextValue {
  preference: ThemePreference;
  /** Theme actually applied after resolving `system`. */
  resolvedTheme: 'light' | 'dark';
  setPreference: (preference: ThemePreference) => void;
}

/** Theme context; `null` outside `ThemeProvider`. Consume it through `useTheme`. */
export const ThemeContext = createContext<ThemeContextValue | null>(null);
